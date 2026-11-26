import { HttpException, HttpStatus } from '@nestjs/common';
import axios from 'axios';
import moment from 'moment';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuthUser } from '../../../interfaces/auth-user.interface';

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

interface CachedChart {
  data: DayChartPaymentResponse;
  cachedAt: number;
}

const chartCache = new Map<string, CachedChart>();
const CHART_CACHE_TTL = 60 * 1000; // 60 seconds

const parseAmount = (val: any): number => {
  if (val === null || val === undefined) return 0;
  const clean = typeof val === 'string' ? val.replace(/,/g, '').trim() : val;
  const num = Number(clean);
  return isNaN(num) ? 0 : num;
};

/**
 * Extracts a normalized date key (YYYY-MM-DD) from date strings.
 * Handles DD/MM/YYYY, YYYY-MM-DD, ISO 8601, and datetime formats.
 */
function extractDateKey(dateStr: any): string | null {
  if (!dateStr) return null;
  const str = String(dateStr).trim();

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
 *
 * @param prisma PrismaService instance
 * @param userOrQuery AuthUser or DayChartPaymentOptions
 * @param queryOptions DayChartPaymentOptions when user is passed
 */
export async function dayChartPayment(
  prisma: PrismaService,
  userOrQuery?: AuthUser | DayChartPaymentOptions,
  queryOptions?: DayChartPaymentOptions,
): Promise<DayChartPaymentResponse> {
  let user: AuthUser | undefined;
  let query: DayChartPaymentOptions = {};

  if (userOrQuery && 'id' in userOrQuery && 'roleId' in userOrQuery) {
    user = userOrQuery as AuthUser;
    query = queryOptions || {};
  } else if (userOrQuery) {
    query = userOrQuery as DayChartPaymentOptions;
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

  // If fromDate is after toDate, swap them automatically to prevent errors
  if (moment(fromDate).isAfter(moment(toDate))) {
    const temp = fromDate;
    fromDate = toDate;
    toDate = temp;
  }
  const status = query.status !== undefined ? query.status : 'SUCCESS';

  // Cache lookup
  const cacheKey = `${provinceId || 'all'}_${fromDate}_${toDate}_${status || 'all'}`;
  const now = Date.now();
  const cached = chartCache.get(cacheKey);
  if (cached && now - cached.cachedAt < CHART_CACHE_TTL) {
    return cached.data;
  }

  const baseParams: Record<string, any> = {
    page: 1,
    pageSize: 100, // External API maximum limit per page
  };

  if (provinceId) {
    baseParams.provinceId = provinceId;
  }
  if (fromDate) {
    baseParams.paymentDateFrom = fromDate;
  }
  if (toDate) {
    baseParams.paymentDateTo = toDate;
  }
  if (status) {
    baseParams.status = status;
  }

  const headers = {
    Authorization: `Bearer ${token}`,
  };

  try {
    const response = await axios.get(url, {
      params: baseParams,
      headers,
      timeout: 30000,
    });

    let allItems: any[] = Array.isArray(response.data?.items)
      ? [...response.data.items]
      : [];
    const totalCount = Number(response.data?.totalCount) || allItems.length;
    const totalPages = Math.ceil(totalCount / 100);

    // If there are multiple pages, fetch remaining in parallel batches of 10
    if (totalPages > 1) {
      const BATCH_SIZE = 10;
      const maxPages = Math.min(totalPages, 50); // Fetch up to 5,000 transactions

      for (let startPage = 2; startPage <= maxPages; startPage += BATCH_SIZE) {
        const endPage = Math.min(startPage + BATCH_SIZE - 1, maxPages);
        const pagePromises: Promise<any[]>[] = [];

        for (let p = startPage; p <= endPage; p++) {
          pagePromises.push(
            axios
              .get(url, {
                params: { ...baseParams, page: p, pageSize: 100 },
                headers,
                timeout: 15000,
              })
              .then((r) => r.data?.items || [])
              .catch(() => []),
          );
        }

        const batchResults = await Promise.all(pagePromises);
        for (const items of batchResults) {
          if (Array.isArray(items)) {
            allItems.push(...items);
          }
        }
      }
    }

    // Initialize daily map with 0s for every date in range
    const dateMap = generateDateMap(fromDate, toDate);
    let totalAmountSum = 0;

    for (const item of allItems) {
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
      branchId: provinceId || null,
      paymentDateFrom: fromDate,
      paymentDateTo: toDate,
      totalAmount: Math.round(totalAmountSum * 100) / 100,
      totalTransactions,
      dailySummary,
      items: dailySummary,
    };

    // Store in cache
    chartCache.set(cacheKey, { data: result, cachedAt: now });

    // Periodic cache cleanup
    if (chartCache.size > 200) {
      for (const [k, v] of chartCache.entries()) {
        if (now - v.cachedAt > CHART_CACHE_TTL) {
          chartCache.delete(k);
        }
      }
    }

    return result;
  } catch (error: any) {
    // If external API returns 404 (No records found), return gracefully with 0 amounts
    if (error?.response?.status === 404) {
      const dateMap = generateDateMap(fromDate, toDate);
      const sortedDates = Array.from(dateMap.keys()).sort();
      const dailySummary: DailySummaryItem[] = sortedDates.map((dateStr) => {
        const m = moment(dateStr, 'YYYY-MM-DD');
        return {
          date: dateStr,
          displayDate: m.isValid() ? m.format('DD/MM/YYYY') : dateStr,
          day: m.isValid() ? m.date() : 0,
          month: m.isValid() ? m.month() + 1 : 0,
          year: m.isValid() ? m.year() : 0,
          totalAmount: 0,
          transactionCount: 0,
        };
      });

      return {
        branchId: provinceId || null,
        paymentDateFrom: fromDate,
        paymentDateTo: toDate,
        totalAmount: 0,
        totalTransactions: 0,
        dailySummary,
        items: dailySummary,
      };
    }

    console.error(
      'Error in dayChartPayment from external API:',
      error?.response?.data || error.message,
    );

    if (error.response) {
      throw new HttpException(
        error.response.data || 'Failed to fetch transaction data',
        error.response.status || HttpStatus.BAD_REQUEST,
      );
    }

    throw new HttpException(
      error.message || 'Internal Server Error',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
}

export const getDayChartPayment = dayChartPayment;
