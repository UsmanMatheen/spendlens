import {
  QueryClient,
  useQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "./toast";
import { createAuthClient } from "better-auth/react";
import type { Account, Budget, Transaction } from "../shared/types";
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30000, retry: 1, refetchOnWindowFocus: true },
    mutations: { retry: 0 },
  },
});
export const authClient = createAuthClient();
/** One problem the server found in a request, such as a field of an uploaded file. */
export interface ErrorDetail {
  path: string;
  message: string;
}
/**
 * A failed request. `message` folds the details in (one line for a toast); `title` is the
 * server's own `error` text and `details` the list, for screens that show them separately.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly title: string;
  readonly details: ErrorDetail[];
  constructor(status: number, error?: string, details: ErrorDetail[] = []) {
    super(
      details.map((d) => `${d.path}: ${d.message}`).join("; ") ||
        error ||
        `Request failed (${status})`,
    );
    this.status = status;
    this.title = error || `Request failed (${status})`;
    this.details = details;
  }
}
export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch("/api" + path, {
    credentials: "same-origin",
    ...options,
    headers: {
      ...(options.body instanceof FormData
        ? {}
        : { "Content-Type": "application/json" }),
      // The server works out "today" (this month, imports without a year) in the user's zone.
      "X-Timezone": Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...options.headers,
    },
  });
  const data: unknown = await response.json().catch(() => {
    if (response.ok) throw new Error("The server sent an unreadable reply.");
    return {};
  });
  if (!response.ok) {
    const error = data as {
      error?: string;
      details?: ErrorDetail[];
    };
    throw new ApiError(response.status, error.error, error.details);
  }
  return data as T;
}
export const send = <T = Record<string, unknown>>(
  path: string,
  data: unknown = {},
  method = "POST",
) => api<T>(path, { method, body: JSON.stringify(data) });
/** `enabled: false` holds the request back, e.g. until someone is signed in. */
export function useData<T>(path: string, enabled = true) {
  return useQuery({ queryKey: [path], queryFn: () => api<T>(path), enabled });
}
/**
 * Transactions waiting for review across all months and accounts: the same set the
 * Review inbox lists, so every count in the app agrees with it.
 */
export function useReviewCount(enabled = true) {
  return useData<TransactionPage>("/transactions?review=true&size=1", enabled)
    .data?.count;
}
/**
 * A mutation that refreshes every query when it succeeds and says so in a toast. A failure is
 * a toast too, unless the caller shows it inline (`inlineError`): one error, in one place.
 */
export function useAction<TInput = void, TOutput = unknown>(
  fn: (input: TInput) => Promise<TOutput>,
  message = "Saved",
  { inlineError = false }: { inlineError?: boolean } = {},
) {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await cache.invalidateQueries();
      if (message) toast.success(message);
    },
    onError: (e) => {
      if (!inlineError) toast.error(e.message);
    },
  });
}
export interface Bootstrap {
  accounts: Account[];
  budgets: Budget[];
  preferences: {
    weekStart: number;
    excludeFixedNoSpend: boolean;
    onboarded: boolean;
  };
  items: {
    id: string;
    institution: string;
    status: string;
    lastSync: string | null;
    lastSuccess: string | null;
    syncError: string | null;
    lastWebhook: string | null;
  }[];
  plaidConfigured: boolean;
  plaidEnvironment: string;
  aiEnabled: boolean;
  demoEnabled: boolean;
  categories: string[];
}
export interface TransactionPage {
  rows: Transaction[];
  count: number;
  page: number;
  size: number;
}
