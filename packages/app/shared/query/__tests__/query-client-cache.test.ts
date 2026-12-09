import { onlineManager, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projectKeys } from "../../../projects/hooks/project-keys";
import {
  DEFAULT_QUERY_GC_TIME_MS,
  isListQueryKey,
  LIST_QUERY_GC_TIME_MS,
  LIST_QUERY_KEY_SEGMENT,
  makeQueryClient,
} from "../query-client";

const REACT_QUERY_STOCK_GC_TIME_MS = 5 * 60 * 1000;

const LIST_KEY = projectKeys.list({ teamId: "team-1" });
const DETAIL_KEY = projectKeys.detail("project-1");

describe("makeQueryClient gcTime constants", () => {
  it("keeps the base default on React Query's stock 5-minute window", () => {
    expect(DEFAULT_QUERY_GC_TIME_MS).toBe(300_000);
    expect(DEFAULT_QUERY_GC_TIME_MS).toBe(REACT_QUERY_STOCK_GC_TIME_MS);

    const client = makeQueryClient();
    expect(client.getDefaultOptions().queries?.gcTime).toBe(300_000);
  });

  it("pins the listing retention window to 30 minutes, six times the stock window", () => {
    expect(LIST_QUERY_GC_TIME_MS).toBe(1_800_000);
    expect(LIST_QUERY_GC_TIME_MS).toBeGreaterThan(DEFAULT_QUERY_GC_TIME_MS);
  });

  it("keeps the listing window well above the default staleTime so back-nav reads cache", () => {
    const client = makeQueryClient();
    const staleTime = Number(
      client.getDefaultOptions().queries?.staleTime ?? 0
    );
    expect(LIST_QUERY_GC_TIME_MS).toBeGreaterThan(staleTime);
  });
});

describe("isListQueryKey", () => {
  it("identifies a listing-family key by its shared marker segment", () => {
    expect(isListQueryKey(LIST_KEY)).toBe(true);
    expect(LIST_KEY[1]).toBe(LIST_QUERY_KEY_SEGMENT);
  });

  it("does not treat a detail key as a listing key", () => {
    expect(isListQueryKey(DETAIL_KEY)).toBe(false);
  });

  it("does not treat a non-array or short key as a listing key", () => {
    expect(isListQueryKey(["projects"])).toBe(false);
  });
});

describe("makeQueryClient per-surface overrides", () => {
  it("defaults reconnect refetch on and honors a narrow opt-out", () => {
    expect(
      makeQueryClient().getDefaultOptions().queries?.refetchOnReconnect
    ).toBe(true);
    expect(
      makeQueryClient({ refetchOnReconnect: false }).getDefaultOptions().queries
        ?.refetchOnReconnect
    ).toBe(false);
  });

  it("resumes an online-mode query when the client reconnects", async () => {
    const client = makeQueryClient();
    const queryFn = vi.fn(() => Promise.resolve("canonical"));
    client.mount();
    try {
      onlineManager.setOnline(false);

      const queryPromise = client.fetchQuery({
        queryKey: ["branches", "reconnect-contract"],
        queryFn,
      });
      await vi.waitFor(() =>
        expect(
          client.getQueryState(["branches", "reconnect-contract"])?.fetchStatus
        ).toBe("paused")
      );
      expect(queryFn).not.toHaveBeenCalled();

      onlineManager.setOnline(true);
      await expect(queryPromise).resolves.toBe("canonical");
      expect(queryFn).toHaveBeenCalledOnce();
    } finally {
      onlineManager.setOnline(true);
      client.unmount();
    }
  });

  it("lets an explicit gcTime override win for a listing query (per-surface opt-out)", () => {
    const client = makeQueryClient();
    const fetchListing = vi.fn(() => Promise.resolve(["a"]));
    const resolved = client.defaultQueryOptions({
      queryKey: LIST_KEY,
      queryFn: fetchListing,
      gcTime: 0,
    });
    expect(resolved.gcTime).toBe(0);
  });

  it("scopes a listing query up to the 30-minute window when no gcTime is set", () => {
    const client = makeQueryClient();
    const resolved = client.defaultQueryOptions({
      queryKey: LIST_KEY,
      queryFn: () => Promise.resolve([]),
    });
    expect(resolved.gcTime).toBe(LIST_QUERY_GC_TIME_MS);
  });

  it("leaves a detail query on the stock 5-minute window", () => {
    const client = makeQueryClient();
    const resolved = client.defaultQueryOptions({
      queryKey: DETAIL_KEY,
      queryFn: () => Promise.resolve({}),
    });
    expect(resolved.gcTime).toBe(DEFAULT_QUERY_GC_TIME_MS);
  });

  it("disables the listing scope-up when a base gcTime override is supplied (SSR path)", () => {
    const client = makeQueryClient({ gcTime: Number.POSITIVE_INFINITY });
    const resolved = client.defaultQueryOptions({
      queryKey: LIST_KEY,
      queryFn: () => Promise.resolve([]),
    });
    expect(resolved.gcTime).toBe(Number.POSITIVE_INFINITY);
  });

  it("keeps the desktop infinite-staleTime client on stock base gcTime for detail queries", () => {
    const client = makeQueryClient({ staleTime: Number.POSITIVE_INFINITY });
    const resolved = client.defaultQueryOptions({
      queryKey: DETAIL_KEY,
      queryFn: () => Promise.resolve({}),
    });
    expect(resolved.gcTime).toBe(DEFAULT_QUERY_GC_TIME_MS);
    expect(client.getDefaultOptions().queries?.staleTime).toBe(
      Number.POSITIVE_INFINITY
    );
  });
});

describe("makeQueryClient retention (remount behavior)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps an unmounted LISTING resident past the stock 5-minute window and back-nav reads cache", async () => {
    const client = makeQueryClient();
    const fetchListing = vi.fn(() => Promise.resolve(["a", "b", "c"]));

    const observer = new QueryObserver(client, {
      queryKey: LIST_KEY,
      queryFn: fetchListing,
    });
    const unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() =>
      expect(client.getQueryData(LIST_KEY)).toEqual(["a", "b", "c"])
    );
    expect(fetchListing).toHaveBeenCalledTimes(1);

    unsubscribe();

    await vi.advanceTimersByTimeAsync(REACT_QUERY_STOCK_GC_TIME_MS + 60_000);
    expect(client.getQueryData(LIST_KEY)).toEqual(["a", "b", "c"]);

    const remount = new QueryObserver(client, {
      queryKey: LIST_KEY,
      queryFn: fetchListing,
    });
    const remountUnsubscribe = remount.subscribe(() => {});
    const remountResult = remount.getCurrentResult();
    expect(remountResult.data).toEqual(["a", "b", "c"]);
    expect(remountResult.status).toBe("success");
    expect(remountResult.isPending).toBe(false);
    remountUnsubscribe();
  });

  it("evicts an inactive LISTING once the 30-minute window elapses", async () => {
    const client = makeQueryClient();
    const fetchListing = vi.fn(() => Promise.resolve(["x"]));

    const observer = new QueryObserver(client, {
      queryKey: LIST_KEY,
      queryFn: fetchListing,
    });
    const unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() =>
      expect(client.getQueryData(LIST_KEY)).toEqual(["x"])
    );
    unsubscribe();

    await vi.advanceTimersByTimeAsync(LIST_QUERY_GC_TIME_MS + 60_000);
    expect(client.getQueryData(LIST_KEY)).toBeUndefined();
  });

  it("evicts an inactive DETAIL query on the stock 5-minute window, NOT the listing window", async () => {
    const client = makeQueryClient();
    const fetchDetail = vi.fn(() => Promise.resolve({ big: "payload" }));

    const observer = new QueryObserver(client, {
      queryKey: DETAIL_KEY,
      queryFn: fetchDetail,
    });
    const unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() =>
      expect(client.getQueryData(DETAIL_KEY)).toEqual({ big: "payload" })
    );
    unsubscribe();

    await vi.advanceTimersByTimeAsync(REACT_QUERY_STOCK_GC_TIME_MS + 60_000);
    expect(client.getQueryData(DETAIL_KEY)).toBeUndefined();
  });

  it("still retains a detail query through the stock window before that boundary", async () => {
    const client = makeQueryClient();
    const observer = new QueryObserver(client, {
      queryKey: DETAIL_KEY,
      queryFn: () => Promise.resolve({ big: "payload" }),
    });
    const unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() =>
      expect(client.getQueryData(DETAIL_KEY)).toEqual({ big: "payload" })
    );
    unsubscribe();

    await vi.advanceTimersByTimeAsync(REACT_QUERY_STOCK_GC_TIME_MS - 60_000);
    expect(client.getQueryData(DETAIL_KEY)).toEqual({ big: "payload" });
  });
});
