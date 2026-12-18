import axios from 'axios';
import moment from 'moment';
import { PrismaService } from '../../../prisma/prisma.service';
import { selectBranch } from '../../branch/services/selectBranch';
import {
  ExternalPaymentApiResponse,
  fetchPageWithRetry,
  getPaymentApiConfig,
  handlePaymentApiError,
  normalizeDateInput,
  parseAmount,
  paymentHttpClient,
  pruneExpiringCache,
} from './payment-shared';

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
  payment_id?: number;
  paid_amount?: number | string | null;
  province_id?: number | string | null;
  provinceId?: number | string | null;
}

interface CachedBranchChart {
  data: BranchChartPaymentResponse;
  cachedAt: number;
  ttl: number;
}

const chartCache = new Map<string, CachedBranchChart>();
const inFlightRequests = new Map<string, Promise<BranchChartPaymentResponse>>();

const TODAY_CACHE_TTL = 60 * 1000; // 60 seconds for today/future dates
const PAST_CACHE_TTL = 10 * 60 * 1000; // 10 minutes for historical dates
const MAX_CACHE_ENTRIES = 200;
const PAGE_SIZE = 100;
const BATCH_SIZE = 10;
const MAX_PAGES = 200; // Up to 20,000 transactions per day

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
 * Aggregates a batch of payment items directly into branchMap (deduplicating by payment_id).
 */
function aggregateItems(
  items: ExternalPaymentItem[],
  branchMap: Map<number, BranchSummaryItem>,
  seenIds: Set<number>,
): { amountSum: number; txCount: number } {
  let amountSum = 0;
  let txCount = 0;

  for (const item of items) {
    if (item.payment_id !== undefined && item.payment_id !== null) {
      if (seenIds.has(item.payment_id)) continue;
      seenIds.add(item.payment_id);
    }

    const amount = parseAmount(item.paid_amount);
    const provId = Number(item.province_id ?? item.provinceId);

    if (!provId || Number.isNaN(provId)) continue;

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

function storeCache(
  cacheKey: string,
  data: BranchChartPaymentResponse,
  ttl: number,
) {
  const now = Date.now();
  chartCache.set(cacheKey, { data, cachedAt: now, ttl });
  pruneExpiringCache(chartCache, MAX_CACHE_ENTRIES, TODAY_CACHE_TTL, now);
}

/**
 * Summarizes payment amounts for a given day broken down by each
 * province_id, matched against branch.id from selectBranch to include branch names.
 */
export async function branchChartPayment(
  prisma: PrismaService,
  query: BranchChartPaymentOptions = {},
): Promise<BranchChartPaymentResponse> {
  const { url, headers } = getPaymentApiConfig();

  // Validate & normalize target date (defaults to today)
  const todayStr = moment().format('YYYY-MM-DD');
  const targetDate = normalizeDateInput(query.date, todayStr);
  const status = query.status !== undefined ? query.status : 'SUCCESS';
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

    // Fetch branches and page 1 in parallel
    const [branchesResult, firstPageResult] = await Promise.allSettled([
      selectBranch(prisma) as Promise<BranchOption[]>,
      paymentHttpClient.get<ExternalPaymentApiResponse<ExternalPaymentItem>>(
        url,
        {
          params: baseParams,
          headers,
          timeout: 30000,
        },
      ),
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

      handlePaymentApiError(error, 'branchChartPayment');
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
    const seenIds = new Set<number>();
    let totalAmountSum = 0;
    let totalTransactions = 0;

    const firstAgg = aggregateItems(firstItems, branchMap, seenIds);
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
            fetchPageWithRetry<ExternalPaymentItem>(
              url,
              { ...baseParams, page: p, pageSize: PAGE_SIZE },
              headers,
              300,
            ),
          );
        }

        const batchResults = await Promise.all(pagePromises);
        for (const pageRes of batchResults) {
          if (pageRes.failed) {
            hasIncompleteData = true;
            continue;
          }
          const agg = aggregateItems(pageRes.items, branchMap, seenIds);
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
