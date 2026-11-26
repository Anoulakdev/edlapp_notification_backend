import { HttpException, HttpStatus } from '@nestjs/common';
import axios from 'axios';
import moment from 'moment';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuthUser } from '../../../interfaces/auth-user.interface';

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

interface CachedChart {
  data: MonthChartPaymentResponse;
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
 * Extracts year and month (1-12) from date strings.
 * Handles DD/MM/YYYY, YYYY-MM-DD, ISO 8601, and datetime formats.
 */
function extractYearAndMonth(
  dateStr: any,
): { year: number; month: number } | null {
  if (!dateStr) return null;
  const str = String(dateStr).trim();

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
 *
 * @param prisma PrismaService instance
 * @param userOrQuery AuthUser or MonthChartPaymentOptions
 * @param queryOptions MonthChartPaymentOptions when user is passed
 */
export async function monthChartPayment(
  prisma: PrismaService,
  userOrQuery?: AuthUser | MonthChartPaymentOptions,
  queryOptions?: MonthChartPaymentOptions,
): Promise<MonthChartPaymentResponse> {
  let user: AuthUser | undefined;
  let query: MonthChartPaymentOptions = {};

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

  // Resolve target year (defaults to current year)
  const currentYear = moment().year();
  const parsedYear = Number(query.year);
  const targetYear =
    parsedYear && !isNaN(parsedYear) && parsedYear > 2000
      ? parsedYear
      : currentYear;

  const fromDate = `${targetYear}-01-01`;
  const toDate = `${targetYear}-12-31`;
  const status = query.status !== undefined ? query.status : 'SUCCESS';

  // Cache lookup
  const cacheKey = `month_${provinceId || 'all'}_${targetYear}_${status}`;
  const now = Date.now();
  const cached = chartCache.get(cacheKey);
  if (cached && now - cached.cachedAt < CHART_CACHE_TTL) {
    return cached.data;
  }

  const baseParams: Record<string, any> = {
    page: 1,
    pageSize: 100, // External API maximum limit per page
    paymentDateFrom: fromDate,
    paymentDateTo: toDate,
    status,
  };

  if (provinceId) {
    baseParams.provinceId = provinceId;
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

    const allItems: any[] = Array.isArray(response.data?.items)
      ? [...response.data.items]
      : [];
    const totalCount = Number(response.data?.totalCount) || allItems.length;
    const totalPages = Math.ceil(totalCount / 100);

    // If there are multiple pages, fetch remaining in parallel batches of 10
    if (totalPages > 1) {
      const BATCH_SIZE = 10;
      const maxPages = Math.min(totalPages, 100); // Fetch up to 10,000 transactions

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

    // Initialize map for 12 months with 0s
    const monthMap = init12Months();
    let totalAmountSum = 0;

    for (const item of allItems) {
      const amount = parseAmount(item.paid_amount);
      const parsed = extractYearAndMonth(item.paid_at || item.created_at);

      if (!parsed) continue;

      // Filter by target year (based on paid_at)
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

    // Build ordered list for all 12 months
    const monthlySummary: MonthlySummaryItem[] = [];
    for (let m = 1; m <= 12; m++) {
      const entry = monthMap.get(m) || { totalAmount: 0, transactionCount: 0 };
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
      branchId: provinceId || null,
      year: targetYear,
      totalAmount: Math.round(totalAmountSum * 100) / 100,
      totalTransactions,
      monthlySummary,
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
      const monthlySummary: MonthlySummaryItem[] = [];
      for (let m = 1; m <= 12; m++) {
        monthlySummary.push({
          month: m,
          monthName: LAO_MONTHS[m - 1],
          year: targetYear,
          totalAmount: 0,
          transactionCount: 0,
        });
      }

      return {
        branchId: provinceId || null,
        year: targetYear,
        totalAmount: 0,
        totalTransactions: 0,
        monthlySummary,
      };
    }

    console.error(
      'Error in monthChartPayment from external API:',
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

export const getMonthChartPayment = monthChartPayment;
