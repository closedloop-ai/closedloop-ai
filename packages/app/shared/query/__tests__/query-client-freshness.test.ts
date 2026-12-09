import {
  focusManager,
  onlineManager,
  QueryObserver,
} from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projectKeys } from "../../../projects/hooks/project-keys";
import {
  DEFAULT_QUERY_STALE_TIME_MS,
  FOCUS_REFETCH_ERROR_COOLDOWN_MS,
  makeQueryClient,
  shouldRefetchOnFocus,
} from "../query-client";

const LIST_KEY = projectKeys.list({ teamId: "team-freshness" });

async function mountObservedClient(
  options?: Parameters<typeof makeQueryClient>[0]
) {
  const client = makeQueryClient(options);
  const queryFn = vi.fn(() => Promise.resolve("value"));
  client.mount();
  const observer = new QueryObserver(client, { queryKey: LIST_KEY, queryFn });
  const unsubscribe = observer.subscribe(() => {});
  await vi.waitFor(() => {
    if (queryFn.mock.calls.length < 1) {
      throw new Error("initial fetch has not landed yet");
    }
  });
  return {
    client,
    observer,
    queryFn,
    dispose: () => {
      unsubscribe();
      client.unmount();
    },
  };
}

function markStale(
  client: ReturnType<typeof makeQueryClient>,
  value = "value"
) {
  client.setQueryData(LIST_KEY, value, {
    updatedAt: Date.now() - (DEFAULT_QUERY_STALE_TIME_MS + 1000),
  });
}

function fireWindowFocus() {
  focusManager.setFocused(false);
  focusManager.setFocused(true);
}

async function mountErroredObservedClient(
  options?: Parameters<typeof makeQueryClient>[0]
) {
  const client = makeQueryClient(options);
  const queryFn = vi.fn(() => Promise.reject(new Error("network down")));
  client.mount();
  const observer = new QueryObserver(client, {
    queryKey: LIST_KEY,
    queryFn,
    retry: false,
  });
  const unsubscribe = observer.subscribe(() => {});
  await vi.waitFor(() => {
    if (observer.getCurrentResult().status !== "error") {
      throw new Error("query has not reached its error state yet");
    }
  });
  return {
    client,
    observer,
    queryFn,
    dispose: () => {
      unsubscribe();
      client.unmount();
    },
  };
}

afterEach(() => {
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
});

describe("web shell freshness (no push stream)", () => {
  it("refetches a stale list when the window regains focus", async () => {
    const web = await mountObservedClient();
    try {
      markStale(web.client);
      fireWindowFocus();
      await vi.waitFor(() => expect(web.queryFn).toHaveBeenCalledTimes(2));
    } finally {
      web.dispose();
    }
  });

  it("refetches a stale list when connectivity returns", async () => {
    const web = await mountObservedClient();
    try {
      markStale(web.client);
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
      await vi.waitFor(() => expect(web.queryFn).toHaveBeenCalledTimes(2));
    } finally {
      web.dispose();
    }
  });

  it("does NOT refetch a still-fresh list on focus, so staleTime bounds the request volume", async () => {
    const fresh = await mountObservedClient();
    const stale = await mountObservedClient();
    try {
      markStale(stale.client);
      fireWindowFocus();
      await vi.waitFor(() => expect(stale.queryFn).toHaveBeenCalledTimes(2));
      expect(fresh.queryFn).toHaveBeenCalledTimes(1);
    } finally {
      fresh.dispose();
      stale.dispose();
    }
  });

  it("keeps the rendered rows and success state during a focus refetch, so user state is not clobbered", async () => {
    const client = makeQueryClient();
    let releaseRefetch: (rows: string) => void = () => {};
    let calls = 0;
    const queryFn = vi.fn(() => {
      calls += 1;
      if (calls === 1) {
        return Promise.resolve("rows-v1");
      }
      return new Promise<string>((resolve) => {
        releaseRefetch = resolve;
      });
    });
    client.mount();
    const observer = new QueryObserver(client, { queryKey: LIST_KEY, queryFn });
    const unsubscribe = observer.subscribe(() => {});
    try {
      await vi.waitFor(() =>
        expect(observer.getCurrentResult().data).toBe("rows-v1")
      );

      markStale(client, "rows-v1");
      fireWindowFocus();
      await vi.waitFor(() =>
        expect(observer.getCurrentResult().isFetching).toBe(true)
      );

      const during = observer.getCurrentResult();
      expect(during.status).toBe("success");
      expect(during.data).toBe("rows-v1");

      releaseRefetch("rows-v2");
      await vi.waitFor(() =>
        expect(observer.getCurrentResult().data).toBe("rows-v2")
      );
      expect(observer.getCurrentResult().status).toBe("success");
    } finally {
      unsubscribe();
      client.unmount();
    }
  });
});

describe("per-surface opt-outs are honored end to end", () => {
  it("does not refetch on focus for a desktop-local-shaped client", async () => {
    const web = await mountObservedClient();
    const local = await mountObservedClient({ refetchOnWindowFocus: false });
    try {
      markStale(web.client);
      markStale(local.client);
      fireWindowFocus();
      await vi.waitFor(() => expect(web.queryFn).toHaveBeenCalledTimes(2));
      expect(local.queryFn).toHaveBeenCalledTimes(1);
    } finally {
      web.dispose();
      local.dispose();
    }
  });

  it("does not refetch on reconnect for a desktop-cloud-shaped client", async () => {
    const web = await mountObservedClient();
    const cloud = await mountObservedClient({
      refetchOnWindowFocus: true,
      refetchOnReconnect: false,
    });
    try {
      markStale(web.client);
      markStale(cloud.client);
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
      await vi.waitFor(() => expect(web.queryFn).toHaveBeenCalledTimes(2));
      expect(cloud.queryFn).toHaveBeenCalledTimes(1);
    } finally {
      web.dispose();
      cloud.dispose();
    }
  });

  it("still refetches a desktop-cloud-shaped client on focus", async () => {
    const cloud = await mountObservedClient({
      refetchOnWindowFocus: true,
      refetchOnReconnect: false,
    });
    try {
      markStale(cloud.client);
      fireWindowFocus();
      await vi.waitFor(() => expect(cloud.queryFn).toHaveBeenCalledTimes(2));
    } finally {
      cloud.dispose();
    }
  });
});

describe("errored queries are not re-fetched on every focus", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-08-11T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds an errored query inside the cooldown while an explicit opt-in still refetches", async () => {
    const cooled = await mountErroredObservedClient();
    const verbatim = await mountErroredObservedClient({
      refetchOnWindowFocus: true,
    });
    try {
      fireWindowFocus();
      await vi.waitFor(() => expect(verbatim.queryFn).toHaveBeenCalledTimes(2));
      expect(cooled.queryFn).toHaveBeenCalledTimes(1);
    } finally {
      cooled.dispose();
      verbatim.dispose();
    }
  });

  it("refetches on focus once the failure is older than the cooldown", async () => {
    const cooled = await mountErroredObservedClient();
    try {
      vi.setSystemTime(Date.now() + FOCUS_REFETCH_ERROR_COOLDOWN_MS + 1000);
      fireWindowFocus();
      await vi.waitFor(() => expect(cooled.queryFn).toHaveBeenCalledTimes(2));
    } finally {
      cooled.dispose();
    }
  });

  it("never withholds a reconnect refetch, which is the recovery event", async () => {
    const cooled = await mountErroredObservedClient();
    try {
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
      await vi.waitFor(() => expect(cooled.queryFn).toHaveBeenCalledTimes(2));
    } finally {
      cooled.dispose();
    }
  });
});

describe("shouldRefetchOnFocus policy", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-11T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("allows focus refetch for a query that is not errored", () => {
    expect(
      shouldRefetchOnFocus({
        state: { errorUpdatedAt: 0, status: "success" },
      })
    ).toBe(true);
  });

  it("withholds focus refetch strictly inside the cooldown", () => {
    expect(
      shouldRefetchOnFocus({
        state: {
          errorUpdatedAt: Date.now() - (FOCUS_REFETCH_ERROR_COOLDOWN_MS - 1),
          status: "error",
        },
      })
    ).toBe(false);
  });

  it("allows focus refetch exactly at the cooldown boundary", () => {
    expect(
      shouldRefetchOnFocus({
        state: {
          errorUpdatedAt: Date.now() - FOCUS_REFETCH_ERROR_COOLDOWN_MS,
          status: "error",
        },
      })
    ).toBe(true);
  });
});

describe("both halves of a surface refresh together (ISS-5975)", () => {
  it("revalidates every stale mounted query from ONE focus event", async () => {
    const client = makeQueryClient();
    const tableKey = projectKeys.list({ teamId: "sessions-table" });
    const tilesKey = projectKeys.list({ teamId: "sessions-usage-tiles" });
    const fetchTable = vi.fn(() => Promise.resolve("rows"));
    const fetchTiles = vi.fn(() => Promise.resolve("totals"));
    client.mount();
    const tableObserver = new QueryObserver(client, {
      queryKey: tableKey,
      queryFn: fetchTable,
    });
    const tilesObserver = new QueryObserver(client, {
      queryKey: tilesKey,
      queryFn: fetchTiles,
    });
    const unsubscribeTable = tableObserver.subscribe(() => {});
    const unsubscribeTiles = tilesObserver.subscribe(() => {});
    try {
      await vi.waitFor(() => {
        const table = tableObserver.getCurrentResult();
        const tiles = tilesObserver.getCurrentResult();
        if (
          table.data === undefined ||
          table.isFetching ||
          tiles.data === undefined ||
          tiles.isFetching
        ) {
          throw new Error("initial fetches have not both settled yet");
        }
      });

      const staleAt = Date.now() - (DEFAULT_QUERY_STALE_TIME_MS + 1000);
      client.setQueryData(tableKey, "rows", { updatedAt: staleAt });
      client.setQueryData(tilesKey, "totals", { updatedAt: staleAt });

      fireWindowFocus();

      await vi.waitFor(() => expect(fetchTable).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(fetchTiles).toHaveBeenCalledTimes(2));
    } finally {
      unsubscribeTable();
      unsubscribeTiles();
      client.unmount();
    }
  });
});
