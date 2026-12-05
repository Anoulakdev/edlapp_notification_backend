import { HttpException, HttpStatus } from '@nestjs/common';
import http from 'http';
import https from 'https';
import axios from 'axios';
import moment from 'moment';
import { PrismaService } from '../../../prisma/prisma.service';
import { selectBranch } from '../../branch/services/selectBranch';

export interface BranchChartPaymentOptions {
  date?: string;
  status?: string;
}

export interface BranchSummaryItem {
  provinceId: number;
  branchId: number;
  branchName: string;
  branchCode: string | null;
  totalAmount: number;
  transactionCount: number;
}

export interface BranchChartPaymentResponse {
  date: string;
  totalAmount: number;
  totalTransactions: number;
  branchSummary: BranchSummaryItem[];
}

interface BranchOption {
  id: number;
  name: string;
  code: string | null;
}

interface ExternalPaymentItem {
  paid_amount?: number | string | null;
  province_id?: number | string | null;
  provinceId?: number | string | null;
}

interface ExternalPaymentApiResponse {
  items?: ExternalPaymentItem[];
  totalCount?: number | string;
}

interface CachedBranchChart {
  data: BranchChartPaymentResponse;
  cachedAt: number;
  ttl: number;
}

const paymentHttpClient = axios.create({
  httpAgent: new http.Agent({ keepAlive: true, maxSockets: 20 }),
  httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 20 }),
  timeout: 30000,
});

const chartCache = new Map<string, CachedBranchChart>();
const inFlightRequests = new Map<string, Promise<BranchChartPaymentResponse>>();

const TODAY_CACHE_TTL = 60 * 1000; // 60 seconds for today/future dates
const PAST_CACHE_TTL = 10 * 60 * 1000; // 10 minutes for historical dates
const PAGE_SIZE = 100;
const BATCH_SIZE = 10;
const MAX_PAGES = 200; // Up to 20,000 transactions per day

const parseAmount = (val: unknown): number => {
  if (val === null || val === undefined) return 0;
  const clean = typeof val === 'string' ? val.replace(/,/g, '').trim() : val;
  const num = Number(clean);
  return isNaN(num) ? 0 : num;
};

/**
 * Validates and normalizes date input to YYYY-MM-DD. Defaults to today if omitted.
 */
function normalizeDate(dateInput?: string): string {
  if (!dateInput || !String(dateInput).trim()) {
    return moment().format('YYYY-MM-DD');
  }

  const trimmed = String(dateInput).trim();
  const parsed = moment(trimmed, ['YYYY-MM-DD', 'DD/MM/YYYY'], true);
  if (!parsed.isValid()) {
    throw new HttpException(
      'Invalid date format. Expected YYYY-MM-DD',
      HttpStatus.BAD_REQUEST,
    );
  }

  return parsed.format('YYYY-MM-DD');
}

/**
 * Builds an ordered map of all branches (from selectBranch) initialized to 0.
 */
function buildBranchMap(
  branches: BranchOption[],
): Map<number, BranchSummaryItem> {
  const branchMap = new Map<number, BranchSummaryItem>();
  for (const b of branches) {
    const id = Number(b.id);
    branchMap.set(id, {
      provinceId: id,
      branchId: id,
      branchName: b.name,
      branchCode: b.code ?? null,
      totalAmount: 0,
      transactionCount: 0,
    });
  }
  return branchMap;
}

/**
 * Aggregates a batch of payment items directly into branchMap to minimize memory usage.
 */
function aggregateItems(
  items: ExternalPaymentItem[],
  branchMap: Map<number, BranchSummaryItem>,
): { amountSum: number; txCount: number } {
  let amountSum = 0;
  let txCount = 0;

  for (const item of items) {
    const amount = parseAmount(item.paid_amount);
    const provId = Number(item.province_id ?? item.provinceId);

    if (!provId || isNaN(provId)) continue;

    const entry = branchMap.get(provId);
    if (entry) {
      entry.totalAmount += amount;
      entry.transactionCount += 1;
    } else {
      branchMap.set(provId, {
        provinceId: provId,
        branchId: provId,
        branchName: `ສາຂາ ${provId}`,
        branchCode: null,
        totalAmount: amount,
        transactionCount: 1,
      });
    }

    amountSum += amount;
    txCount += 1;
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
  data: BranchChartPaymentResponse,
  ttl: number,
) {
  const now = Date.now();
  chartCache.set(cacheKey, { data, cachedAt: now, ttl });

  // Periodic cache cleanup
  if (chartCache.size > 200) {
    for (const [k, v] of chartCache.entries()) {
      if (now - v.cachedAt >= v.ttl) {
        chartCache.delete(k);
      }
    }
  }
}

/**
 * Summarizes payment amounts for a given day broken down by each
 * province_id, matched against branch.id from selectBranch to include branch names.
 */
export async function branchChartPayment(
  prisma: PrismaService,
  query: BranchChartPaymentOptions = {},
): Promise<BranchChartPaymentResponse> {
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

  // Validate & normalize target date (defaults to today)
  const targetDate = normalizeDate(query.date);
  const status = query.status !== undefined ? query.status : 'SUCCESS';
  const todayStr = moment().format('YYYY-MM-DD');
  const cacheTtl = targetDate < todayStr ? PAST_CACHE_TTL : TODAY_CACHE_TTL;

  // Cache lookup
  const cacheKey = `branch_${targetDate}_${status || 'all'}`;
  const cached = chartCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < cached.ttl) {
    return cached.data;
  }

  // In-flight deduplication (prevents cache stampede from concurrent requests)
  const existingRequest = inFlightRequests.get(cacheKey);
  if (existingRequest) {
    return existingRequest;
  }

  const fetchPromise = (async (): Promise<BranchChartPaymentResponse> => {
    const baseParams: Record<string, string | number> = {
      page: 1,
      pageSize: PAGE_SIZE,
      paymentDateFrom: targetDate,
      paymentDateTo: targetDate,
    };

    if (status) {
      baseParams.status = status;
    }

    const headers = {
      Authorization: `Bearer ${token}`,
    };

    // Fetch branches and page 1 in parallel
    const [branchesResult, firstPageResult] = await Promise.allSettled([
      selectBranch(prisma) as Promise<BranchOption[]>,
      paymentHttpClient.get<ExternalPaymentApiResponse>(url, {
        params: baseParams,
        headers,
        timeout: 30000,
      }),
    ]);

    if (branchesResult.status === 'rejected') {
      throw branchesResult.reason;
    }
    const branches = branchesResult.value;

    if (firstPageResult.status === 'rejected') {
      const error: unknown = firstPageResult.reason;

      // If external API returns 404 (No records found), return & cache all branches with 0 amounts
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        const emptyResult: BranchChartPaymentResponse = {
          date: targetDate,
          totalAmount: 0,
          totalTransactions: 0,
          branchSummary: Array.from(buildBranchMap(branches).values()),
        };
        storeCache(cacheKey, emptyResult, cacheTtl);
        return emptyResult;
      }

      if (axios.isAxiosError(error)) {
        console.error(
          'Error in branchChartPayment from external API:',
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
      console.error('Error in branchChartPayment:', message);
      throw new HttpException(message, HttpStatus.INTERNAL_SERVER_ERROR);
    }

    const firstResponse = firstPageResult.value;
    const firstItems: ExternalPaymentItem[] = Array.isArray(
      firstResponse.data?.items,
    )
      ? firstResponse.data.items
      : [];
    const totalCount =
      Number(firstResponse.data?.totalCount) || firstItems.length;
    const totalPages = Math.ceil(totalCount / PAGE_SIZE);

    // Initialize summary map for all branches and aggregate page 1 immediately
    const branchMap = buildBranchMap(branches);
    let totalAmountSum = 0;
    let totalTransactions = 0;

    const firstAgg = aggregateItems(firstItems, branchMap);
    totalAmountSum += firstAgg.amountSum;
    totalTransactions += firstAgg.txCount;

    let hasIncompleteData = false;

    // Fetch & aggregate remaining pages in parallel batches of 10
    if (totalPages > 1) {
      if (totalPages > MAX_PAGES) {
        console.warn(
          `[branchChartPayment] ${targetDate} has ${totalPages} pages (${totalCount} tx); capped at ${MAX_PAGES} pages.`,
        );
        hasIncompleteData = true;
      }

      const maxPages = Math.min(totalPages, MAX_PAGES);

      for (let startPage = 2; startPage <= maxPages; startPage += BATCH_SIZE) {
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
          const agg = aggregateItems(pageRes.items, branchMap);
          totalAmountSum += agg.amountSum;
          totalTransactions += agg.txCount;
        }
      }
    }

    const branchSummary: BranchSummaryItem[] = Array.from(
      branchMap.values(),
    ).map((entry) => ({
      ...entry,
      totalAmount: Math.round(entry.totalAmount * 100) / 100,
    }));

    const result: BranchChartPaymentResponse = {
      date: targetDate,
      totalAmount: Math.round(totalAmountSum * 100) / 100,
      totalTransactions,
      branchSummary,
    };

    // Only store in cache when all pages succeeded cleanly
    if (!hasIncompleteData) {
      storeCache(cacheKey, result, cacheTtl);
    } else {
      console.warn(
        `[branchChartPayment] Skipped caching partial result for ${targetDate}`,
      );
    }

    return result;
  })();

  inFlightRequests.set(cacheKey, fetchPromise);

  try {
    return await fetchPromise;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}

export const getBranchChartPayment = branchChartPayment;
