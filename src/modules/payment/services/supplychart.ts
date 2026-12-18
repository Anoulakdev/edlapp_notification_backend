import moment from 'moment';
import { AuthUser } from '../../../interfaces/auth-user.interface';
import {
  getPaymentApiConfig,
  handlePaymentApiError,
  normalizeDateInput,
  parseAmount,
  pruneExpiringCache,
  resolveTargetProvinces,
  streamProvincePages,
} from './payment-shared';

export const SUPPLY_TYPES: {
  id: number;
  name: string;
  aliases: string[];
}[] = [
  { id: 1, name: 'ທີ່ຢູ່ອາໄສ', aliases: ['1', 'ທີ່ຢູ່ອາໄສ'] },
  { id: 2, name: 'ທູດອົງການສາກົນ', aliases: ['2', 'ທູດອົງການສາກົນ'] },
  {
    id: 3,
    name: 'ທຸລະກິດຄ້າຂາຍທົ່ວໄປ',
    aliases: ['3', 'ທຸລະກິດຄ້າຂາຍທົ່ວໄປ', 'ທຸລະກິດຄ້າຂາຍທົວໄປ'],
  },
  { id: 4, name: 'ທຸລະກິດບັນເທີງ', aliases: ['4', 'ທຸລະກິດບັນເທີງ'] },
  { id: 5, name: 'ອຸດສາຫະກຳ', aliases: ['5', 'ອຸດສາຫະກຳ'] },
  { id: 6, name: 'ລັດບໍລິຫານ', aliases: ['6', 'ລັດບໍລິຫານ'] },
  { id: 7, name: 'ກະສິກຳ', aliases: ['7', 'ກະສິກຳ'] },
  { id: 8, name: 'ໄຟຊົ່ວຄາວ', aliases: ['8', 'ໄຟຊົ່ວຄາວ'] },
  {
    id: 9,
    name: 'ທຸລະກິດສຶກສາແລະກິລາ',
    aliases: ['9', 'ທຸລະກິດສຶກສາແລະກິລາ'],
  },
  { id: 10, name: 'ໄຟຟ້າສຳຮອງ', aliases: ['10', 'ໄຟຟ້າສຳຮອງ'] },
];

const SUPPLY_LOOKUP = new Map<string, number>();
for (const s of SUPPLY_TYPES) {
  for (const alias of s.aliases) {
    SUPPLY_LOOKUP.set(alias.trim().toLowerCase(), s.id);
  }
}

export interface SupplyChartPaymentOptions {
  branchId?: string | number;
  paymentDateFrom?: string;
  paymentDateTo?: string;
  status?: string;
}

export interface SupplySummaryItem {
  supplyId: number; // 1 - 10
  supplyName: string;
  totalAmount: number;
  transactionCount: number;
}

export interface SupplyChartPaymentResponse {
  branchId?: number | null;
  paymentDateFrom: string;
  paymentDateTo: string;
  totalAmount: number;
  totalTransactions: number;
  supplySummary: SupplySummaryItem[];
}

interface ExternalPaymentItem {
  payment_id?: number;
  paid_amount?: number | string | null;
  supply_desc?: string | number | null;
  supplyDesc?: string | number | null;
}

interface CachedSupplyChart {
  data: SupplyChartPaymentResponse;
  cachedAt: number;
  ttl: number;
}

const chartCache = new Map<string, CachedSupplyChart>();
const inFlightRequests = new Map<string, Promise<SupplyChartPaymentResponse>>();

const CURRENT_CACHE_TTL = 60 * 1000; // 60 seconds
const PAST_CACHE_TTL = 10 * 60 * 1000; // 10 minutes for historical ranges
const MAX_CACHE_ENTRIES = 200;
const PAGE_SIZE = 100;
const BATCH_SIZE = 10;
const MAX_PAGES = 200; // Up to 20,000 transactions

/**
 * Resolves supply_desc (either numeric ID "1".."10" or Lao name) to supply ID 1..10.
 */
function resolveSupplyId(rawSupply: unknown): number | null {
  if (typeof rawSupply !== 'string' && typeof rawSupply !== 'number') {
    return null;
  }
  const key = String(rawSupply).trim().toLowerCase();
  if (!key) return null;

  const exact = SUPPLY_LOOKUP.get(key);
  if (exact !== undefined) return exact;

  // Fallback: match numeric prefix like "1.ທີ່ຢູ່ອາໄສ"
  const numMatch = key.match(/^(\d{1,2})\b/);
  if (numMatch) {
    const id = Number(numMatch[1]);
    if (id >= 1 && id <= 10) return id;
  }

  return null;
}

/**
 * Initializes ordered map for all 10 supply types with 0 amounts.
 */
function initSupplyMap(): Map<number, SupplySummaryItem> {
  const map = new Map<number, SupplySummaryItem>();
  for (const s of SUPPLY_TYPES) {
    map.set(s.id, {
      supplyId: s.id,
      supplyName: s.name,
      totalAmount: 0,
      transactionCount: 0,
    });
  }
  return map;
}

/**
 * Summarizes payment amounts broken down by the 10 electricity supply types (supplyDesc 1..10)
 * for a given branch and date range.
 * When Role 10 user.branchId is 19 or 20, merges both province_id 19 and 20.
 */
export async function supplyChartPayment(
  user?: AuthUser,
  query: SupplyChartPaymentOptions = {},
): Promise<SupplyChartPaymentResponse> {
  const { url, headers } = getPaymentApiConfig();

  const { targetProvinceIds, responseBranchId, provinceKey } =
    resolveTargetProvinces(user, query.branchId);

  // Resolve & validate dates: default to current month start and today if omitted
  const todayStr = moment().format('YYYY-MM-DD');
  const monthStartStr = moment().startOf('month').format('YYYY-MM-DD');
  let fromDate = normalizeDateInput(query.paymentDateFrom, monthStartStr);
  let toDate = normalizeDateInput(query.paymentDateTo, todayStr);

  if (fromDate > toDate) {
    const temp = fromDate;
    fromDate = toDate;
    toDate = temp;
  }

  const status = query.status !== undefined ? query.status : 'SUCCESS';
  const cacheTtl = toDate < todayStr ? PAST_CACHE_TTL : CURRENT_CACHE_TTL;

  // Cache lookup
  const cacheKey = `supply_${provinceKey}_${fromDate}_${toDate}_${status || 'all'}`;
  const cached = chartCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < cached.ttl) {
    return { ...cached.data, branchId: responseBranchId };
  }

  // In-flight deduplication
  const existingRequest = inFlightRequests.get(cacheKey);
  if (existingRequest) {
    const data = await existingRequest;
    return { ...data, branchId: responseBranchId };
  }

  const fetchPromise = (async (): Promise<SupplyChartPaymentResponse> => {
    const baseFilterParams: Record<string, string | number> = {
      paymentDateFrom: fromDate,
      paymentDateTo: toDate,
    };

    if (status) {
      baseFilterParams.status = status;
    }

    try {
      const supplyMap = initSupplyMap();
      const seenIds = new Set<number>();
      let totalAmountSum = 0;
      let totalTransactions = 0;

      const aggregateBatch = (items: ExternalPaymentItem[]) => {
        for (const item of items) {
          if (item.payment_id !== undefined && item.payment_id !== null) {
            if (seenIds.has(item.payment_id)) continue;
            seenIds.add(item.payment_id);
          }

          const amount = parseAmount(item.paid_amount);
          const supplyId = resolveSupplyId(item.supply_desc ?? item.supplyDesc);
          if (!supplyId) continue;

          const entry = supplyMap.get(supplyId);
          if (entry) {
            entry.totalAmount += amount;
            entry.transactionCount += 1;
            totalAmountSum += amount;
            totalTransactions += 1;
          }
        }
      };

      const results = await Promise.all(
        targetProvinceIds.map((provId) =>
          streamProvincePages<ExternalPaymentItem>({
            url,
            baseFilterParams,
            headers,
            provinceId: provId,
            pageSize: PAGE_SIZE,
            batchSize: BATCH_SIZE,
            maxPages: MAX_PAGES,
            logContext: `supplyChartPayment ${fromDate}..${toDate}`,
            onBatch: aggregateBatch,
          }),
        ),
      );

      const hasIncompleteData = results.some((r) => r.hasIncompleteData);

      const supplySummary: SupplySummaryItem[] = Array.from(
        supplyMap.values(),
      ).map((entry) => ({
        ...entry,
        totalAmount: Math.round(entry.totalAmount * 100) / 100,
      }));

      const result: SupplyChartPaymentResponse = {
        branchId: responseBranchId,
        paymentDateFrom: fromDate,
        paymentDateTo: toDate,
        totalAmount: Math.round(totalAmountSum * 100) / 100,
        totalTransactions,
        supplySummary,
      };

      if (!hasIncompleteData) {
        const cacheNow = Date.now();
        chartCache.set(cacheKey, {
          data: result,
          cachedAt: cacheNow,
          ttl: cacheTtl,
        });
        pruneExpiringCache(
          chartCache,
          MAX_CACHE_ENTRIES,
          CURRENT_CACHE_TTL,
          cacheNow,
        );
      }

      return result;
    } catch (error: unknown) {
      handlePaymentApiError(error, 'supplyChartPayment');
    }
  })();

  inFlightRequests.set(cacheKey, fetchPromise);

  try {
    return await fetchPromise;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}

export const getSupplyChartPayment = supplyChartPayment;
