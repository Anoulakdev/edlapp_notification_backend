import { HttpException, HttpStatus } from '@nestjs/common';
import axios from 'axios';
import moment from 'moment';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuthUser } from '../../../interfaces/auth-user.interface';
import { selectBranch } from '../../branch/services/selectBranch';
import {
  ExternalPaymentApiResponse,
  fetchPageWithRetry,
  getPaymentApiConfig,
  parseAmount,
  paymentHttpClient,
  pruneExpiringCache,
  resolveTargetProvinces,
} from './payment-shared';

export interface FindAllPaymentOptions {
  branchId?: string;
  accountNo?: string;
  paymentDateFrom?: string;
  paymentDateTo?: string;
  status?: string;
  supplyDesc?: string;
  page?: number;
  pageSize?: number;
}

interface BranchOption {
  id: number;
  name: string;
  code: string | null;
}

interface ExternalPaymentItem {
  payment_id?: number;
  province_id?: number | string | null;
  provinceId?: number | string | null;
  paid_amount?: number | string | null;
  paid_at?: string | null;
  created_at?: string | null;
  [key: string]: unknown;
}

interface CachedTotal {
  totalAmount: number;
  cachedAt: number;
}

interface CachedMergedPayments {
  items: ExternalPaymentItem[];
  totalAmount: number;
  cachedAt: number;
}

interface ProvinceFetchResult {
  items: ExternalPaymentItem[];
  hasPartialFailure: boolean;
}

const summaryCache = new Map<string, CachedTotal>();
const mergedCache = new Map<string, CachedMergedPayments>();
const inFlightSummary = new Map<string, Promise<number>>();
const inFlightMerged = new Map<
  string,
  Promise<{ items: ExternalPaymentItem[]; totalAmount: number }>
>();

const SUMMARY_CACHE_TTL = 60 * 1000; // 60 seconds
const MAX_SUMMARY_CACHE_ENTRIES = 200;
const MAX_MERGED_CACHE_ENTRIES = 20;
const EXTERNAL_PAGE_SIZE = 100;
const BATCH_SIZE = 10;
const MAX_PAGES = 50;

const FALLBACK_DATE_FORMATS = [
  'DD/MM/YYYY HH:mm:ss',
  'DD/MM/YYYY HH:mm',
  'YYYY-MM-DD HH:mm:ss',
  'DD/MM/YYYY',
];

const getItemTimestamp = (item: ExternalPaymentItem): number => {
  const dateStr = item.paid_at || item.created_at;
  if (!dateStr) return 0;
  const trimmed = String(dateStr).trim();
  if (!trimmed) return 0;

  // Fast path for ISO 8601 strings
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    const isoTs = Date.parse(trimmed.replace(' ', 'T'));
    if (!Number.isNaN(isoTs)) return isoTs;
  }

  // Fallback for DD/MM/YYYY HH:mm:ss or other BCEL date formats
  const parsed = moment(trimmed, FALLBACK_DATE_FORMATS, true);
  if (parsed.isValid()) {
    return parsed.valueOf();
  }

  const nativeTs = Date.parse(trimmed);
  return Number.isNaN(nativeTs) ? 0 : nativeTs;
};

async function fetchAllItemsForProvince(
  url: string,
  headers: Record<string, string>,
  baseFilterParams: Record<string, string | number>,
  provinceId: number,
): Promise<ProvinceFetchResult> {
  try {
    const firstRes = await paymentHttpClient.get<
      ExternalPaymentApiResponse<ExternalPaymentItem>
    >(url, {
      params: {
        ...baseFilterParams,
        provinceId,
        page: 1,
        pageSize: EXTERNAL_PAGE_SIZE,
      },
      headers,
      timeout: 30000,
    });

    const firstItems = Array.isArray(firstRes.data?.items)
      ? firstRes.data.items
      : [];
    const totalCount = Number(firstRes.data?.totalCount) || firstItems.length;
    const rawTotalPages = Math.ceil(totalCount / EXTERNAL_PAGE_SIZE);
    let hasPartialFailure = rawTotalPages > MAX_PAGES;

    if (hasPartialFailure) {
      console.warn(
        `[findAllPayment] province=${provinceId} has ${rawTotalPages} pages (${totalCount} tx); capped at ${MAX_PAGES} pages.`,
      );
    }

    const totalPages = Math.min(rawTotalPages, MAX_PAGES);

    if (totalPages <= 1) {
      return { items: firstItems, hasPartialFailure };
    }

    const allItems: ExternalPaymentItem[] = [...firstItems];

    for (let startPage = 2; startPage <= totalPages; startPage += BATCH_SIZE) {
      const endPage = Math.min(startPage + BATCH_SIZE - 1, totalPages);
      const pagePromises: Promise<{
        items: ExternalPaymentItem[];
        failed: boolean;
      }>[] = [];

      for (let p = startPage; p <= endPage; p++) {
        pagePromises.push(
          fetchPageWithRetry<ExternalPaymentItem>(
            url,
            {
              ...baseFilterParams,
              provinceId,
              page: p,
              pageSize: EXTERNAL_PAGE_SIZE,
            },
            headers,
          ),
        );
      }

      const batchResults = await Promise.all(pagePromises);
      for (const pageResult of batchResults) {
        if (pageResult.failed) {
          hasPartialFailure = true;
        }
        allItems.push(...pageResult.items);
      }
    }

    return { items: allItems, hasPartialFailure };
  } catch (err: unknown) {
    if (axios.isAxiosError(err) && err.response?.status === 404) {
      return { items: [], hasPartialFailure: false };
    }
    throw err;
  }
}

export async function findAllPayment(
  prisma: PrismaService,
  user: AuthUser,
  query: FindAllPaymentOptions = {},
) {
  try {
    const { url, headers } = getPaymentApiConfig();

    const rawPage = Number(query.page);
    const rawPageSize = Number(query.pageSize);
    const page =
      Number.isFinite(rawPage) && rawPage >= 1 ? Math.trunc(rawPage) : 1;
    const pageSize =
      Number.isFinite(rawPageSize) && rawPageSize >= 1
        ? Math.min(EXTERNAL_PAGE_SIZE, Math.trunc(rawPageSize))
        : 10;

    // Start branch lookup in parallel (hits 5-min MemoryCache when warm)
    const branchesPromise = selectBranch(prisma) as Promise<BranchOption[]>;

    const buildAttachBranchName = (branches: BranchOption[]) => {
      const branchMap = new Map<number, BranchOption>();
      for (const b of branches) {
        branchMap.set(Number(b.id), b);
      }

      return (items: ExternalPaymentItem[]) =>
        items.map((item) => {
          const rawProvinceId = item.province_id ?? item.provinceId;
          const provinceIdNum =
            rawProvinceId !== null &&
            rawProvinceId !== undefined &&
            rawProvinceId !== ''
              ? Number(rawProvinceId)
              : NaN;
          const matchedBranch = !Number.isNaN(provinceIdNum)
            ? branchMap.get(provinceIdNum)
            : undefined;

          return {
            ...item,
            branchName: matchedBranch?.name ?? null,
          };
        });
    };

    const baseFilterParams: Record<string, string | number> = {};
    if (query.status) baseFilterParams.status = query.status;
    if (query.paymentDateFrom)
      baseFilterParams.paymentDateFrom = query.paymentDateFrom;
    if (query.paymentDateTo)
      baseFilterParams.paymentDateTo = query.paymentDateTo;
    if (query.accountNo) baseFilterParams.accountNo = query.accountNo;
    if (query.supplyDesc) baseFilterParams.supplyDesc = query.supplyDesc;

    const { targetProvinceIds, isPairedBranch19And20 } = resolveTargetProvinces(
      user,
      query.branchId,
    );

    // Special case: Role 10 user with branchId 19 or 20 views both province_id 19 and 20
    if (isPairedBranch19And20) {
      const mergedCacheKey = `19_20_${baseFilterParams.status || ''}_${baseFilterParams.paymentDateFrom || ''}_${baseFilterParams.paymentDateTo || ''}_${baseFilterParams.accountNo || ''}_${baseFilterParams.supplyDesc || ''}`;
      const now = Date.now();
      const cachedMerged = mergedCache.get(mergedCacheKey);

      const getMergedData = async (): Promise<{
        items: ExternalPaymentItem[];
        totalAmount: number;
      }> => {
        if (cachedMerged && now - cachedMerged.cachedAt < SUMMARY_CACHE_TTL) {
          return {
            items: cachedMerged.items,
            totalAmount: cachedMerged.totalAmount,
          };
        }

        const existingInFlight = inFlightMerged.get(mergedCacheKey);
        if (existingInFlight) {
          return existingInFlight;
        }

        const promise = (async () => {
          const [res19, res20] = await Promise.all([
            fetchAllItemsForProvince(url, headers, baseFilterParams, 19),
            fetchAllItemsForProvince(url, headers, baseFilterParams, 20),
          ]);

          const seenIds = new Set<number>();
          const decorated: {
            item: ExternalPaymentItem;
            ts: number;
            id: number;
          }[] = [];
          let totalAmount = 0;

          for (const item of [...res19.items, ...res20.items]) {
            if (item.payment_id !== undefined && item.payment_id !== null) {
              if (seenIds.has(item.payment_id)) continue;
              seenIds.add(item.payment_id);
            }
            totalAmount += parseAmount(item.paid_amount);
            decorated.push({
              item,
              ts: getItemTimestamp(item),
              id: Number(item.payment_id) || 0,
            });
          }

          // O(N) precomputed timestamp sort
          decorated.sort((a, b) => {
            const timeDiff = b.ts - a.ts;
            if (timeDiff !== 0) return timeDiff;
            return b.id - a.id;
          });

          const mergedItems = decorated.map((d) => d.item);
          const hasPartialFailure =
            res19.hasPartialFailure || res20.hasPartialFailure;

          if (!hasPartialFailure) {
            const cacheNow = Date.now();
            mergedCache.set(mergedCacheKey, {
              items: mergedItems,
              totalAmount,
              cachedAt: cacheNow,
            });
            pruneExpiringCache(
              mergedCache,
              MAX_MERGED_CACHE_ENTRIES,
              SUMMARY_CACHE_TTL,
              cacheNow,
            );
          }

          return { items: mergedItems, totalAmount };
        })().finally(() => {
          inFlightMerged.delete(mergedCacheKey);
        });

        inFlightMerged.set(mergedCacheKey, promise);
        return promise;
      };

      const [{ items: mergedItems, totalAmount }, branches] = await Promise.all(
        [getMergedData(), branchesPromise],
      );

      const attachBranchName = buildAttachBranchName(branches);
      const totalCount = mergedItems.length;
      const totalPages = totalCount > 0 ? Math.ceil(totalCount / pageSize) : 0;
      const startIndex = (page - 1) * pageSize;
      const pagedItems = mergedItems.slice(startIndex, startIndex + pageSize);

      return {
        items: attachBranchName(pagedItems),
        page,
        pageSize,
        totalCount,
        totalPages,
        totalAmount,
      };
    }

    const params: Record<string, string | number> = {
      ...baseFilterParams,
      page,
      pageSize,
    };

    const singleProvinceId = targetProvinceIds[0];
    if (singleProvinceId !== undefined) {
      params.provinceId = singleProvinceId;
    }

    const [response, branches] = await Promise.all([
      paymentHttpClient.get<ExternalPaymentApiResponse<ExternalPaymentItem>>(
        url,
        {
          params,
          timeout: 30000,
          headers,
        },
      ),
      branchesPromise,
    ]);

    const attachBranchName = buildAttachBranchName(branches);
    const rawItems = Array.isArray(response.data?.items)
      ? response.data.items
      : [];

    let totalAmount = 0;
    if (
      response.data?.totalAmount !== undefined &&
      response.data?.totalAmount !== null
    ) {
      totalAmount = parseAmount(response.data.totalAmount);
    } else if (
      response.data?.total_amount !== undefined &&
      response.data?.total_amount !== null
    ) {
      totalAmount = parseAmount(response.data.total_amount);
    } else if (response.data && Array.isArray(response.data.items)) {
      if ((response.data.totalPages ?? 1) <= 1 && page === 1) {
        totalAmount = rawItems.reduce(
          (sum, item) => sum + parseAmount(item.paid_amount),
          0,
        );
      } else {
        const cacheKey = `${params.provinceId || 'all'}_${params.status || ''}_${params.paymentDateFrom || ''}_${params.paymentDateTo || ''}_${params.accountNo || ''}_${params.supplyDesc || ''}`;
        const now = Date.now();
        const cached = summaryCache.get(cacheKey);

        if (cached && now - cached.cachedAt < SUMMARY_CACHE_TTL) {
          totalAmount = cached.totalAmount;
        } else {
          const existingInFlight = inFlightSummary.get(cacheKey);
          if (existingInFlight) {
            totalAmount = await existingInFlight;
          } else {
            const summaryPromise = (async () => {
              try {
                // External BCEL API strictly caps pageSize to 100.
                const totalCount = Number(response.data.totalCount) || 0;
                const totalPages = Math.ceil(totalCount / EXTERNAL_PAGE_SIZE);

                const summaryParams: Record<string, string | number> = {
                  ...baseFilterParams,
                };
                if (params.provinceId !== undefined) {
                  summaryParams.provinceId = params.provinceId;
                }

                let calculatedTotal = 0;
                let hasPartialFailure = totalPages > MAX_PAGES;
                const maxPagesToFetch = Math.min(totalPages, MAX_PAGES);
                const seenIds = new Set<number>();

                const accumulate = (batch: ExternalPaymentItem[]) => {
                  for (const item of batch) {
                    if (
                      item.payment_id !== undefined &&
                      item.payment_id !== null
                    ) {
                      if (seenIds.has(item.payment_id)) continue;
                      seenIds.add(item.payment_id);
                    }
                    calculatedTotal += parseAmount(item.paid_amount);
                  }
                };

                // Reuse already-fetched page 1 when page === 1 and pageSize === 100
                const canReusePage1 =
                  page === 1 && pageSize === EXTERNAL_PAGE_SIZE;
                if (canReusePage1) {
                  accumulate(rawItems);
                }

                const firstPageToFetch = canReusePage1 ? 2 : 1;

                for (
                  let startPage = firstPageToFetch;
                  startPage <= maxPagesToFetch;
                  startPage += BATCH_SIZE
                ) {
                  const endPage = Math.min(
                    startPage + BATCH_SIZE - 1,
                    maxPagesToFetch,
                  );
                  const pagePromises: Promise<{
                    items: ExternalPaymentItem[];
                    failed: boolean;
                  }>[] = [];

                  for (let p = startPage; p <= endPage; p++) {
                    pagePromises.push(
                      fetchPageWithRetry<ExternalPaymentItem>(
                        url,
                        {
                          ...summaryParams,
                          page: p,
                          pageSize: EXTERNAL_PAGE_SIZE,
                        },
                        headers,
                      ),
                    );
                  }

                  const batchResults = await Promise.all(pagePromises);
                  for (const pageResult of batchResults) {
                    if (pageResult.failed) {
                      hasPartialFailure = true;
                      continue;
                    }
                    accumulate(pageResult.items);
                  }
                }

                if (!hasPartialFailure) {
                  const cacheNow = Date.now();
                  summaryCache.set(cacheKey, {
                    totalAmount: calculatedTotal,
                    cachedAt: cacheNow,
                  });
                  pruneExpiringCache(
                    summaryCache,
                    MAX_SUMMARY_CACHE_ENTRIES,
                    SUMMARY_CACHE_TTL,
                    cacheNow,
                  );
                }

                return calculatedTotal;
              } catch (err: unknown) {
                const errMsg: unknown = axios.isAxiosError(err)
                  ? (err.response?.data as unknown) || err.message
                  : err instanceof Error
                    ? err.message
                    : String(err);
                console.error('Failed to fetch summary total amount:', errMsg);
                return rawItems.reduce(
                  (sum, item) => sum + parseAmount(item.paid_amount),
                  0,
                );
              }
            })().finally(() => {
              inFlightSummary.delete(cacheKey);
            });

            inFlightSummary.set(cacheKey, summaryPromise);
            totalAmount = await summaryPromise;
          }
        }
      }
    }

    return {
      ...response.data,
      items: attachBranchName(rawItems),
      totalAmount,
    };
  } catch (error: unknown) {
    if (error instanceof HttpException) {
      throw error;
    }

    if (axios.isAxiosError(error)) {
      // If external API returns 404 (No payment data found), return an empty list gracefully
      if (error.response?.status === 404) {
        return {
          items: [],
          page: Number(query.page) || 1,
          pageSize: Number(query.pageSize) || 10,
          totalCount: 0,
          totalPages: 0,
          totalAmount: 0,
        };
      }

      console.error(
        'Error fetching payments from external API:',
        error.response?.data || error.message,
      );
      if (error.response) {
        throw new HttpException(
          (error.response.data as string | Record<string, unknown>) ||
            'Failed to fetch transaction data',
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
    console.error('Error fetching payments:', message);
    throw new HttpException(message, HttpStatus.INTERNAL_SERVER_ERROR);
  }
}
