import { HttpException, HttpStatus } from '@nestjs/common';
import http from 'http';
import https from 'https';
import axios from 'axios';
import moment from 'moment';
import { AuthUser } from '../../../interfaces/auth-user.interface';

export interface ExternalPaymentApiResponse<T> {
  items?: T[];
  page?: number;
  pageSize?: number;
  totalCount?: number | string;
  totalPages?: number;
  totalAmount?: number | string | null;
  total_amount?: number | string | null;
  [key: string]: unknown;
}

export interface ResolvedProvinceTarget {
  targetProvinceIds: (number | undefined)[];
  responseBranchId: number | null;
  isPairedBranch19And20: boolean;
  provinceKey: string;
}

export interface StreamProvincePagesOptions<T> {
  url: string;
  baseFilterParams: Record<string, string | number>;
  headers: Record<string, string>;
  provinceId?: number;
  pageSize: number;
  batchSize: number;
  maxPages: number;
  logContext: string;
  onBatch: (items: T[]) => void;
}

/**
 * Single shared keep-alive HTTP client across all payment services
 * so TCP/TLS connections are reused and total sockets remain bounded.
 */
export const paymentHttpClient = axios.create({
  httpAgent: new http.Agent({ keepAlive: true, maxSockets: 30 }),
  httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 30 }),
  timeout: 30000,
});

export function getPaymentApiConfig(): {
  url: string;
  headers: Record<string, string>;
} {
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

  return {
    url,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  };
}

export const parseAmount = (val: unknown): number => {
  if (val === null || val === undefined) return 0;
  const clean = typeof val === 'string' ? val.replace(/,/g, '').trim() : val;
  const num = Number(clean);
  return Number.isNaN(num) ? 0 : num;
};

/**
 * Validates and normalizes date input to YYYY-MM-DD.
 * Accepts YYYY-MM-DD or DD/MM/YYYY; falls back to defaultDate when omitted.
 */
export function normalizeDateInput(
  dateInput: string | undefined,
  defaultDate: string,
): string {
  if (!dateInput || !String(dateInput).trim()) {
    return defaultDate;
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
 * Resolves target province IDs for payment queries:
 * - Explicit query.branchId -> that branch only
 * - Role 9 without query.branchId -> all provinces (ignores user.branchId)
 * - Role 10 (or non-Role 9) with user.branchId 19 or 20 -> paired [19, 20]
 * - Role 10 with another user.branchId -> that user's branch
 */
export function resolveTargetProvinces(
  user: AuthUser | undefined,
  queryBranchId?: string | number,
): ResolvedProvinceTarget {
  const parsedQueryBranchId =
    queryBranchId !== undefined && String(queryBranchId).trim() !== ''
      ? Number(queryBranchId)
      : NaN;
  const validQueryBranchId =
    Number.isInteger(parsedQueryBranchId) && parsedQueryBranchId > 0
      ? parsedQueryBranchId
      : null;

  if (validQueryBranchId !== null) {
    return {
      targetProvinceIds: [validQueryBranchId],
      responseBranchId: validQueryBranchId,
      isPairedBranch19And20: false,
      provinceKey: String(validQueryBranchId),
    };
  }

  // Role 9 without explicit branchId views all branches
  const isRole9 = user?.roleId !== undefined && Number(user.roleId) === 9;
  if (isRole9) {
    return {
      targetProvinceIds: [undefined],
      responseBranchId: null,
      isPairedBranch19And20: false,
      provinceKey: 'all',
    };
  }

  const parsedUserBranchId = user?.branchId ? Number(user.branchId) : NaN;
  const userBranchId =
    Number.isInteger(parsedUserBranchId) && parsedUserBranchId > 0
      ? parsedUserBranchId
      : null;

  if (userBranchId === 19 || userBranchId === 20) {
    return {
      targetProvinceIds: [19, 20],
      responseBranchId: userBranchId,
      isPairedBranch19And20: true,
      provinceKey: '19_20',
    };
  }

  if (userBranchId !== null) {
    return {
      targetProvinceIds: [userBranchId],
      responseBranchId: userBranchId,
      isPairedBranch19And20: false,
      provinceKey: String(userBranchId),
    };
  }

  return {
    targetProvinceIds: [undefined],
    responseBranchId: null,
    isPairedBranch19And20: false,
    provinceKey: 'all',
  };
}

/**
 * Fetches a single page with 1 automatic retry on transient failure.
 * Treats HTTP 404 as an empty page without failing.
 */
export async function fetchPageWithRetry<T>(
  url: string,
  params: Record<string, string | number>,
  headers: Record<string, string>,
  retryDelayMs = 200,
): Promise<{ items: T[]; failed: boolean }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await paymentHttpClient.get<ExternalPaymentApiResponse<T>>(
        url,
        {
          params,
          headers,
          timeout: 15000,
        },
      );
      return {
        items: Array.isArray(res.data?.items) ? res.data.items : [],
        failed: false,
      };
    } catch (err: unknown) {
      if (axios.isAxiosError(err) && err.response?.status === 404) {
        return { items: [], failed: false };
      }
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }
    }
  }
  return { items: [], failed: true };
}

/**
 * Streams paginated results for a single province (or all provinces when provinceId is undefined),
 * invoking onBatch immediately per page so callers can aggregate without retaining all items in memory.
 */
export async function streamProvincePages<T>({
  url,
  baseFilterParams,
  headers,
  provinceId,
  pageSize,
  batchSize,
  maxPages,
  logContext,
  onBatch,
}: StreamProvincePagesOptions<T>): Promise<{ hasIncompleteData: boolean }> {
  const params: Record<string, string | number> = {
    ...baseFilterParams,
    page: 1,
    pageSize,
  };
  if (provinceId !== undefined) {
    params.provinceId = provinceId;
  }

  try {
    const firstResponse = await paymentHttpClient.get<
      ExternalPaymentApiResponse<T>
    >(url, {
      params,
      headers,
      timeout: 30000,
    });

    const firstItems = Array.isArray(firstResponse.data?.items)
      ? firstResponse.data.items
      : [];
    const totalCount =
      Number(firstResponse.data?.totalCount) || firstItems.length;
    const totalPages = Math.ceil(totalCount / pageSize);

    onBatch(firstItems);

    let hasIncompleteData = false;
    if (totalPages > maxPages) {
      console.warn(
        `[${logContext}] province=${provinceId ?? 'all'} has ${totalPages} pages (${totalCount} tx); capped at ${maxPages} pages.`,
      );
      hasIncompleteData = true;
    }

    const pagesToFetch = Math.min(totalPages, maxPages);

    for (let startPage = 2; startPage <= pagesToFetch; startPage += batchSize) {
      const endPage = Math.min(startPage + batchSize - 1, pagesToFetch);
      const pagePromises: Promise<{ items: T[]; failed: boolean }>[] = [];

      for (let p = startPage; p <= endPage; p++) {
        pagePromises.push(
          fetchPageWithRetry<T>(url, { ...params, page: p, pageSize }, headers),
        );
      }

      const batchResults = await Promise.all(pagePromises);
      for (const pageRes of batchResults) {
        if (pageRes.failed) {
          hasIncompleteData = true;
          continue;
        }
        onBatch(pageRes.items);
      }
    }

    return { hasIncompleteData };
  } catch (error: unknown) {
    if (axios.isAxiosError(error) && error.response?.status === 404) {
      return { hasIncompleteData: false };
    }
    throw error;
  }
}

/**
 * Evicts expired entries first, then enforces a strict maxEntries hard cap (FIFO).
 */
export function pruneExpiringCache<
  T extends { cachedAt: number; ttl?: number },
>(
  cache: Map<string, T>,
  maxEntries: number,
  defaultTtl: number,
  now = Date.now(),
): void {
  for (const [key, entry] of cache.entries()) {
    const ttl = entry.ttl ?? defaultTtl;
    if (now - entry.cachedAt >= ttl) {
      cache.delete(key);
    }
  }

  while (cache.size > maxEntries) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cache.delete(oldest.value);
  }
}

/**
 * Converts external API or unexpected errors into standardized NestJS HttpException.
 */
export function handlePaymentApiError(
  error: unknown,
  contextLabel: string,
): never {
  if (error instanceof HttpException) {
    throw error;
  }

  if (axios.isAxiosError(error)) {
    console.error(
      `Error in ${contextLabel} from external API:`,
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
  console.error(`Error in ${contextLabel}:`, message);
  throw new HttpException(message, HttpStatus.INTERNAL_SERVER_ERROR);
}
