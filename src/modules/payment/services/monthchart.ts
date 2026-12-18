import { HttpException, HttpStatus } from '@nestjs/common';
import moment from 'moment';
import { AuthUser } from '../../../interfaces/auth-user.interface';
import {
  getPaymentApiConfig,
  handlePaymentApiError,
  parseAmount,
  pruneExpiringCache,
  resolveTargetProvinces,
  streamProvincePages,
} from './payment-shared';

export const LAO_MONTHS = [
  'ມັງກອນ',
  'ກຸມພາ',
  'ມີນາ',
  'ເມສາ',
  'ພຶດສະພາ',
  'ມິຖຸນາ',
  'ກໍລະກົດ',
  'ສິງຫາ',
  'ກັນຍາ',
  'ຕຸລາ',
  'ພະຈິກ',
  'ທັນວາ',
];

export interface MonthChartPaymentOptions {
  branchId?: string | number;
  year?: number | string;
  status?: string;
}

export interface MonthlySummaryItem {
  month: number; // 1 - 12
  monthName: string; // ມັງກອນ, ກຸມພາ, ...
  year: number;
  totalAmount: number;
  transactionCount: number;
}

export interface MonthChartPaymentResponse {
  branchId?: number | null;
  year: number;
  totalAmount: number;
  totalTransactions: number;
  monthlySummary: MonthlySummaryItem[];
}

interface ExternalPaymentItem {
  payment_id?: number;
  paid_amount?: number | string | null;
  paid_at?: string | null;
  created_at?: string | null;
}

interface CachedChart {
  data: MonthChartPaymentResponse;
  cachedAt: number;
  ttl: number;
}

const chartCache = new Map<string, CachedChart>();
const inFlightRequests = new Map<string, Promise<MonthChartPaymentResponse>>();
const CURRENT_CACHE_TTL = 60 * 1000; // 60 seconds for current year
const PAST_CACHE_TTL = 10 * 60 * 1000; // 10 minutes for historical years
const MAX_CACHE_ENTRIES = 200;
const PAGE_SIZE = 100;
const BATCH_SIZE = 10;
const MAX_PAGES = 100;

/**
 * Extracts year and month (1-12) from date strings.
 * Handles DD/MM/YYYY, YYYY-MM-DD, ISO 8601, and datetime formats.
 */
function extractYearAndMonth(
  dateStr: unknown,
): { year: number; month: number } | null {
  const raw =
    typeof dateStr === 'string' || typeof dateStr === 'number'
      ? String(dateStr)
      : dateStr instanceof Date && !Number.isNaN(dateStr.getTime())
        ? dateStr.toISOString()
        : '';
  const str = raw.trim();
  if (!str) return null;

  // Match DD/MM/YYYY or DD-MM-YYYY
  const ddmmyyyyMatch = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (ddmmyyyyMatch) {
    const month = parseInt(ddmmyyyyMatch[2], 10);
    const year = parseInt(ddmmyyyyMatch[3], 10);
    if (month >= 1 && month <= 12) {
      return { year, month };
    }
  }

  // Match YYYY-MM-DD or YYYY/MM/DD
  const yyyymmddMatch = str.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (yyyymmddMatch) {
    const year = parseInt(yyyymmddMatch[1], 10);
    const month = parseInt(yyyymmddMatch[2], 10);
    if (month >= 1 && month <= 12) {
      return { year, month };
    }
  }

  const m = moment(str, [
    'YYYY-MM-DDTHH:mm:ss',
    'YYYY-MM-DD HH:mm:ss',
    'YYYY-MM-DD',
    'DD/MM/YYYY HH:mm:ss',
    'DD/MM/YYYY HH:mm',
    'DD/MM/YYYY',
    moment.ISO_8601,
  ]);
  if (m.isValid()) {
    return { year: m.year(), month: m.month() + 1 };
  }

  return null;
}

/**
 * Pre-populates all 12 months with 0 amounts.
 */
function init12Months(): Map<
  number,
  { totalAmount: number; transactionCount: number }
> {
  const map = new Map<
    number,
    { totalAmount: number; transactionCount: number }
  >();
  for (let m = 1; m <= 12; m++) {
    map.set(m, { totalAmount: 0, transactionCount: 0 });
  }
  return map;
}

/**
 * Summarizes payment amounts by month (12 months in the specified year)
 * for a given branch and year based on paid_at.
 * When Role 10 user.branchId is 19 or 20, merges both province_id 19 and 20.
 */
export async function monthChartPayment(
  user?: AuthUser,
  query: MonthChartPaymentOptions = {},
): Promise<MonthChartPaymentResponse> {
  const { url, headers } = getPaymentApiConfig();

  const { targetProvinceIds, responseBranchId, provinceKey } =
    resolveTargetProvinces(user, query.branchId);

  // Resolve & strictly validate target year (defaults to current year)
  const currentYear = moment().year();
  let targetYear = currentYear;
  if (query.year !== undefined && String(query.year).trim() !== '') {
    const parsedYear = Number(query.year);
    if (
      !Number.isInteger(parsedYear) ||
      parsedYear < 2000 ||
      parsedYear > currentYear + 1
    ) {
      throw new HttpException(
        `Invalid year. Expected integer between 2000 and ${currentYear + 1}`,
        HttpStatus.BAD_REQUEST,
      );
    }
    targetYear = parsedYear;
  }

  const fromDate = `${targetYear}-01-01`;
  const toDate = `${targetYear}-12-31`;
  const status = query.status !== undefined ? query.status : 'SUCCESS';
  const cacheTtl =
    targetYear < currentYear ? PAST_CACHE_TTL : CURRENT_CACHE_TTL;

  // Cache lookup
  const cacheKey = `month_${provinceKey}_${targetYear}_${status || 'all'}`;
  const cached = chartCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < cached.ttl) {
    return { ...cached.data, branchId: responseBranchId };
  }

  const existingRequest = inFlightRequests.get(cacheKey);
  if (existingRequest) {
    const data = await existingRequest;
    return { ...data, branchId: responseBranchId };
  }

  const baseFilterParams: Record<string, string | number> = {
    paymentDateFrom: fromDate,
    paymentDateTo: toDate,
  };
  if (status) baseFilterParams.status = status;

  const fetchPromise = (async (): Promise<MonthChartPaymentResponse> => {
    try {
      const monthMap = init12Months();
      const seenIds = new Set<number>();
      let totalAmountSum = 0;

      const aggregateBatch = (items: ExternalPaymentItem[]) => {
        for (const item of items) {
          if (item.payment_id !== undefined && item.payment_id !== null) {
            if (seenIds.has(item.payment_id)) continue;
            seenIds.add(item.payment_id);
          }

          const amount = parseAmount(item.paid_amount);
          const parsed = extractYearAndMonth(item.paid_at || item.created_at);
          if (!parsed) continue;

          if (
            parsed.year === targetYear &&
            parsed.month >= 1 &&
            parsed.month <= 12
          ) {
            totalAmountSum += amount;
            const entry = monthMap.get(parsed.month);
            if (entry) {
              entry.totalAmount += amount;
              entry.transactionCount += 1;
            }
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
            logContext: `monthChartPayment ${targetYear}`,
            onBatch: aggregateBatch,
          }),
        ),
      );

      const hasIncompleteData = results.some((r) => r.hasIncompleteData);

      // Build ordered list for all 12 months
      const monthlySummary: MonthlySummaryItem[] = [];
      for (let m = 1; m <= 12; m++) {
        const entry = monthMap.get(m) || {
          totalAmount: 0,
          transactionCount: 0,
        };
        monthlySummary.push({
          month: m,
          monthName: LAO_MONTHS[m - 1],
          year: targetYear,
          totalAmount: Math.round(entry.totalAmount * 100) / 100,
          transactionCount: entry.transactionCount,
        });
      }

      const totalTransactions = monthlySummary.reduce(
        (sum, item) => sum + item.transactionCount,
        0,
      );

      const result: MonthChartPaymentResponse = {
        branchId: responseBranchId,
        year: targetYear,
        totalAmount: Math.round(totalAmountSum * 100) / 100,
        totalTransactions,
        monthlySummary,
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
      handlePaymentApiError(error, 'monthChartPayment');
    }
  })();

  inFlightRequests.set(cacheKey, fetchPromise);

  try {
    return await fetchPromise;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}

export const getMonthChartPayment = monthChartPayment;
