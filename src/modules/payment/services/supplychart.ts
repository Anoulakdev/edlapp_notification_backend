import { HttpException, HttpStatus } from '@nestjs/common';
import http from 'http';
import https from 'https';
import axios from 'axios';
import moment from 'moment';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuthUser } from '../../../interfaces/auth-user.interface';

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
  paid_amount?: number | string | null;
  supply_desc?: string | number | null;
  supplyDesc?: string | number | null;
}

interface ExternalPaymentApiResponse {
  items?: ExternalPaymentItem[];
  totalCount?: number | string;
}

interface CachedSupplyChart {
  data: SupplyChartPaymentResponse;
  cachedAt: number;
  ttl: number;
}

const paymentHttpClient = axios.create({
  httpAgent: new http.Agent({ keepAlive: true, maxSockets: 20 }),
  httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 20 }),
  timeout: 30000,
});

const chartCache = new Map<string, CachedSupplyChart>();
const inFlightRequests = new Map<string, Promise<SupplyChartPaymentResponse>>();

const CURRENT_CACHE_TTL = 60 * 1000; // 60 seconds
const PAST_CACHE_TTL = 10 * 60 * 1000; // 10 minutes for historical ranges
const PAGE_SIZE = 100;
const BATCH_SIZE = 10;
const MAX_PAGES = 200; // Up to 20,000 transactions

const parseAmount = (val: unknown): number => {
  if (val === null || val === undefined) return 0;
  const clean = typeof val === 'string' ? val.replace(/,/g, '').trim() : val;
  const num = Number(clean);
  return isNaN(num) ? 0 : num;
};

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
 * Aggregates a batch of payment items directly into supplyMap.
 */
function aggregateItems(
  items: ExternalPaymentItem[],
  supplyMap: Map<number, SupplySummaryItem>,
): { amountSum: number; txCount: number } {
  let amountSum = 0;
  let txCount = 0;

  for (const item of items) {
    const amount = parseAmount(item.paid_amount);
    const supplyId = resolveSupplyId(item.supply_desc ?? item.supplyDesc);

    if (!supplyId) continue;

    const entry = supplyMap.get(supplyId);
    if (entry) {
      entry.totalAmount += amount;
      entry.transactionCount += 1;
      amountSum += amount;
      txCount += 1;
    }
  }

  return { amountSum, txCount };
}

/**
 * Fetches a single page with 1 automatic retry on transient failure.
 */
async function fetchPageWithRetry(
  url: string,
  params: Record<string, string | number>,
  headers: Record<string, string>,
): Promise<{ items: ExternalPaymentItem[]; failed: boolean }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await paymentHttpClient.get<ExternalPaymentApiResponse>(url, {
        params,
        headers,
        timeout: 15000,
      });
      return {
        items: Array.isArray(res.data?.items) ? res.data.items : [],
        failed: false,
      };
    } catch {
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
  }
  return { items: [], failed: true };
}

function storeCache(
  cacheKey: string,
  data: SupplyChartPaymentResponse,
  ttl: number,
) {
  const now = Date.now();
  chartCache.set(cacheKey, { data, cachedAt: now, ttl });

  if (chartCache.size > 200) {
    for (const [k, v] of chartCache.entries()) {
      if (now - v.cachedAt >= v.ttl) {
        chartCache.delete(k);
      }
    }
  }
}

/**
 * Summarizes payment amounts broken down by the 10 electricity supply types (supplyDesc 1..10)
 * for a given branch and date range.
 */
export async function supplyChartPayment(
  prisma: PrismaService,
  userOrQuery?: AuthUser | SupplyChartPaymentOptions,
  queryOptions?: SupplyChartPaymentOptions,
): Promise<SupplyChartPaymentResponse> {
  let user: AuthUser | undefined;
  let query: SupplyChartPaymentOptions = {};

  if (userOrQuery && 'id' in userOrQuery && 'roleId' in userOrQuery) {
    user = userOrQuery;
    query = queryOptions || {};
  } else if (userOrQuery) {
    query = userOrQuery;
  }

  const url = process.env.URL_PAYMENT_API;
  const token = process.env.PAYMENT_TOKEN;

  if (!url) {
    throw new HttpException(
      'URL_PAYMENT_API is not configured in .env',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }

  if (!token) {
    throw new HttpException(
      'PAYMENT_TOKEN is not configured in .env',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }

  // Resolve branch / provinceId
  let provinceId: number | undefined;
  if (query.branchId) {
    provinceId = Number(query.branchId);
  } else if (user?.branchId) {
    provinceId = Number(user.branchId);
  }

  // Resolve dates: default to current month start and today if omitted
  let fromDate =
    query.paymentDateFrom || moment().startOf('month').format('YYYY-MM-DD');
  let toDate = query.paymentDateTo || moment().format('YYYY-MM-DD');

  if (moment(fromDate).isAfter(moment(toDate))) {
    const temp = fromDate;
    fromDate = toDate;
    toDate = temp;
  }

  const status = query.status !== undefined ? query.status : 'SUCCESS';
  const todayStr = moment().format('YYYY-MM-DD');
  const cacheTtl = toDate < todayStr ? PAST_CACHE_TTL : CURRENT_CACHE_TTL;

  // Cache lookup
  const cacheKey = `supply_${provinceId || 'all'}_${fromDate}_${toDate}_${status || 'all'}`;
  const cached = chartCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < cached.ttl) {
    return cached.data;
  }

  // In-flight deduplication
  const existingRequest = inFlightRequests.get(cacheKey);
  if (existingRequest) {
    return existingRequest;
  }

  const fetchPromise = (async (): Promise<SupplyChartPaymentResponse> => {
    const baseParams: Record<string, string | number> = {
      page: 1,
      pageSize: PAGE_SIZE,
      paymentDateFrom: fromDate,
      paymentDateTo: toDate,
    };

    if (provinceId) {
      baseParams.provinceId = provinceId;
    }
    if (status) {
      baseParams.status = status;
    }

    const headers = {
      Authorization: `Bearer ${token}`,
    };

    try {
      const response = await paymentHttpClient.get<ExternalPaymentApiResponse>(
        url,
        {
          params: baseParams,
          headers,
          timeout: 30000,
        },
      );

      const firstItems: ExternalPaymentItem[] = Array.isArray(
        response.data?.items,
      )
        ? response.data.items
        : [];
      const totalCount = Number(response.data?.totalCount) || firstItems.length;
      const totalPages = Math.ceil(totalCount / PAGE_SIZE);

      const supplyMap = initSupplyMap();
      let totalAmountSum = 0;
      let totalTransactions = 0;

      const firstAgg = aggregateItems(firstItems, supplyMap);
      totalAmountSum += firstAgg.amountSum;
      totalTransactions += firstAgg.txCount;

      let hasIncompleteData = false;

      if (totalPages > 1) {
        if (totalPages > MAX_PAGES) {
          console.warn(
            `[supplyChartPayment] ${fromDate}..${toDate} has ${totalPages} pages (${totalCount} tx); capped at ${MAX_PAGES} pages.`,
          );
          hasIncompleteData = true;
        }

        const maxPages = Math.min(totalPages, MAX_PAGES);

        for (
          let startPage = 2;
          startPage <= maxPages;
          startPage += BATCH_SIZE
        ) {
          const endPage = Math.min(startPage + BATCH_SIZE - 1, maxPages);
          const pagePromises: Promise<{
            items: ExternalPaymentItem[];
            failed: boolean;
          }>[] = [];

          for (let p = startPage; p <= endPage; p++) {
            pagePromises.push(
              fetchPageWithRetry(
                url,
                { ...baseParams, page: p, pageSize: PAGE_SIZE },
                headers,
              ),
            );
          }

          const batchResults = await Promise.all(pagePromises);
          for (const pageRes of batchResults) {
            if (pageRes.failed) {
              hasIncompleteData = true;
              continue;
            }
            const agg = aggregateItems(pageRes.items, supplyMap);
            totalAmountSum += agg.amountSum;
            totalTransactions += agg.txCount;
          }
        }
      }

      const supplySummary: SupplySummaryItem[] = Array.from(
        supplyMap.values(),
      ).map((entry) => ({
        ...entry,
        totalAmount: Math.round(entry.totalAmount * 100) / 100,
      }));

      const result: SupplyChartPaymentResponse = {
        branchId: provinceId || null,
        paymentDateFrom: fromDate,
        paymentDateTo: toDate,
        totalAmount: Math.round(totalAmountSum * 100) / 100,
        totalTransactions,
        supplySummary,
      };

      if (!hasIncompleteData) {
        storeCache(cacheKey, result, cacheTtl);
      }

      return result;
    } catch (error: unknown) {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        const emptyResult: SupplyChartPaymentResponse = {
          branchId: provinceId || null,
          paymentDateFrom: fromDate,
          paymentDateTo: toDate,
          totalAmount: 0,
          totalTransactions: 0,
          supplySummary: Array.from(initSupplyMap().values()),
        };
        storeCache(cacheKey, emptyResult, cacheTtl);
        return emptyResult;
      }

      if (axios.isAxiosError(error)) {
        console.error(
          'Error in supplyChartPayment from external API:',
          error.response?.data || error.message,
        );

        if (error.response) {
          const errBody =
            (error.response.data as string | Record<string, unknown>) ||
            'Failed to fetch transaction data';
          throw new HttpException(
            errBody,
            error.response.status || HttpStatus.BAD_REQUEST,
          );
        }

        throw new HttpException(
          error.message || 'Internal Server Error',
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }

      const message =
        error instanceof Error ? error.message : 'Internal Server Error';
      console.error('Error in supplyChartPayment:', message);
      throw new HttpException(message, HttpStatus.INTERNAL_SERVER_ERROR);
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
