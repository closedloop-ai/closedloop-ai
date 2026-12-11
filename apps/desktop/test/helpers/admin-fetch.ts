import type {
  AdminFetchLike,
  AdminFetchResponse,
} from "../../src/main/cost/admin-billing.js";

export type RecordedCall = {
  url: string;
  headers: Record<string, string>;
  signal: AbortSignal | undefined;
};

// A pagination guard that stops working would otherwise loop on the clamped last
// page without yielding, which starves vitest's timeout and hangs the suite.
const MAX_FAKE_FETCH_CALLS = 1000;

/**
 * Build a fake fetch that returns `pages[i]` for the i-th call (clamping to the
 * last page once exhausted) and records each call. `opts.status`/`opts.bodyText`
 * model a non-2xx error body. Throws past MAX_FAKE_FETCH_CALLS.
 */
export function makeFetch(
  pages: unknown[],
  opts?: { status?: number; bodyText?: string }
): { fetch: AdminFetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  let index = 0;
  const fetch: AdminFetchLike = async (url, init) => {
    if (calls.length >= MAX_FAKE_FETCH_CALLS) {
      throw new Error(
        `fake admin fetch called more than ${MAX_FAKE_FETCH_CALLS} times`
      );
    }
    calls.push({ url, headers: init.headers, signal: init.signal });
    const status = opts?.status ?? 200;
    const ok = status >= 200 && status < 300;
    const body = pages[index] ?? pages.at(-1);
    index += 1;
    const response: AdminFetchResponse = {
      ok,
      status,
      json: async () => body,
      text: async () => opts?.bodyText ?? JSON.stringify(body),
    };
    return response;
  };
  return { fetch, calls };
}
