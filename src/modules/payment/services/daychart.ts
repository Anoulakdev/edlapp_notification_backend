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

export interface DayChartPaymentOptions {
  branchId?: string | number;
  paymentDateFrom?: string;
  paymentDateTo?: string;
  status?: string;
}

export interface DailySummaryItem {
  date: string; // YYYY-MM-DD
  displayDate: string; // DD/MM/YYYY
  day: number;
  month: number;
  year: number;
  totalAmount: number;
  transactionCount: number;
}

export interface DayChartPaymentResponse {
  branchId?: number | null;
  paymentDateFrom: string;
  paymentDateTo: string;
  totalAmount: number;
  totalTransactions: number;
  dailySummary: DailySummaryItem[];
  items: DailySummaryItem[];
}

interface ExternalPaymentItem {
  payment_id?: number;
  paid_amount?: number | string | null;
  paid_at?: string | null;
  created_at?: string | null;
}

interface CachedChart {
  data: DayChartPaymentResponse;
  cachedAt: number;
  ttl: number;
}

const chartCache = new Map<string, CachedChart>();
const inFlightRequests = new Map<string, Promise<DayChartPaymentResponse>>();
const CURRENT_CACHE_TTL = 60 * 1000; // 60 seconds
const PAST_CACHE_TTL = 10 * 60 * 1000; // 10 minutes for historical ranges
const MAX_CACHE_ENTRIES = 200;
const PAGE_SIZE = 100;
const BATCH_SIZE = 10;
const MAX_PAGES = 50;

/**
 * Extracts a normalized date key (YYYY-MM-DD) from date strings.
 * Handles DD/MM/YYYY, YYYY-MM-DD, ISO 8601, and datetime formats.
 */
function extractDateKey(dateStr: unknown): string | null {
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
    const day = ddmmyyyyMatch[1].padStart(2, '0');
    const month = ddmmyyyyMatch[2].padStart(2, '0');
    const year = ddmmyyyyMatch[3];
    return `${year}-${month}-${day}`;
  }

  // Match YYYY-MM-DD or YYYY/MM/DD
  const yyyymmddMatch = str.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (yyyymmddMatch) {
    const year = yyyymmddMatch[1];
    const month = yyyymmddMatch[2].padStart(2, '0');
    const day = yyyymmddMatch[3].padStart(2, '0');
    return `${year}-${month}-${day}`;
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
    return m.format('YYYY-MM-DD');
  }

  return null;
}

/**
 * Pre-populates all dates in the range [fromDate ... toDate] with 0 amounts.
 */
function generateDateMap(
  fromDate: string,
  toDate: string,
): Map<string, { totalAmount: number; transactionCount: number }> {
  const dateMap = new Map<
    string,
    { totalAmount: number; transactionCount: number }
  >();
  const mStart = moment(fromDate, 'YYYY-MM-DD');
  const mEnd = moment(toDate, 'YYYY-MM-DD');

  if (mStart.isValid() && mEnd.isValid() && mStart.isSameOrBefore(mEnd)) {
    const curr = mStart.clone();
    let daysCount = 0;
    while (curr.isSameOrBefore(mEnd) && daysCount < 366) {
      dateMap.set(curr.format('YYYY-MM-DD'), {
        totalAmount: 0,
        transactionCount: 0,
      });
      curr.add(1, 'day');
      daysCount++;
    }
  }

  return dateMap;
}

/**
 * Summarizes payment amounts by day (paid_amount sum per day) for a given branch and date range.
 * When Role 10 user.branchId is 19 or 20, merges both province_id 19 and 20.
 */
export async function dayChartPayment(
  user?: AuthUser,
  query: DayChartPaymentOptions = {},
): Promise<DayChartPaymentResponse> {
  const { url, headers } = getPaymentApiConfig();

  const { targetProvinceIds, responseBranchId, provinceKey } =
    resolveTargetProvinces(user, query.branchId);

  // Resolve & validate dates: default to current month start and today if omitted
  const todayStr = moment().format('YYYY-MM-DD');
  const monthStartStr = moment().startOf('month').format('YYYY-MM-DD');
  let fromDate = normalizeDateInput(query.paymentDateFrom, monthStartStr);
  let toDate = normalizeDateInput(query.paymentDateTo, todayStr);

  // If fromDate is after toDate, swap them automatically
  if (fromDate > toDate) {
    const temp = fromDate;
    fromDate = toDate;
    toDate = temp;
  }

  const status = query.status !== undefined ? query.status : 'SUCCESS';
  const cacheTtl = toDate < todayStr ? PAST_CACHE_TTL : CURRENT_CACHE_TTL;

  // Cache lookup
  const cacheKey = `${provinceKey}_${fromDate}_${toDate}_${status || 'all'}`;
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

  const fetchPromise = (async (): Promise<DayChartPaymentResponse> => {
    try {
      const dateMap = generateDateMap(fromDate, toDate);
      const seenIds = new Set<number>();
      let totalAmountSum = 0;

      const aggregateBatch = (items: ExternalPaymentItem[]) => {
        for (const item of items) {
          if (item.payment_id !== undefined && item.payment_id !== null) {
            if (seenIds.has(item.payment_id)) continue;
            seenIds.add(item.payment_id);
          }

          const amount = parseAmount(item.paid_amount);
          const dateKey = extractDateKey(item.paid_at || item.created_at);
          if (!dateKey) continue;

          totalAmountSum += amount;

          const existing = dateMap.get(dateKey);
          if (existing) {
            existing.totalAmount += amount;
            existing.transactionCount += 1;
          } else {
            dateMap.set(dateKey, { totalAmount: amount, transactionCount: 1 });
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
            logContext: `dayChartPayment ${fromDate}..${toDate}`,
            onBatch: aggregateBatch,
          }),
        ),
      );

      const hasIncompleteData = results.some((r) => r.hasIncompleteData);

      // Convert map to sorted daily list
      const sortedDates = Array.from(dateMap.keys()).sort();
      const dailySummary: DailySummaryItem[] = sortedDates.map((dateStr) => {
        const entry = dateMap.get(dateStr)!;
        const m = moment(dateStr, 'YYYY-MM-DD');
        return {
          date: dateStr,
          displayDate: m.isValid() ? m.format('DD/MM/YYYY') : dateStr,
          day: m.isValid() ? m.date() : 0,
          month: m.isValid() ? m.month() + 1 : 0,
          year: m.isValid() ? m.year() : 0,
          totalAmount: Math.round(entry.totalAmount * 100) / 100,
          transactionCount: entry.transactionCount,
        };
      });

      const totalTransactions = dailySummary.reduce(
        (sum, item) => sum + item.transactionCount,
        0,
      );

      const result: DayChartPaymentResponse = {
        branchId: responseBranchId,
        paymentDateFrom: fromDate,
        paymentDateTo: toDate,
        totalAmount: Math.round(totalAmountSum * 100) / 100,
        totalTransactions,
        dailySummary,
        items: dailySummary,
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
      handlePaymentApiError(error, 'dayChartPayment');
    }
  })();

  inFlightRequests.set(cacheKey, fetchPromise);

  try {
    return await fetchPromise;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}

export const getDayChartPayment = dayChartPayment;
