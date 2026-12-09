import {
  GRID_PREFERENCE_ROUTE,
  GridPreferenceGridKey,
  GridPreferenceKind,
  GridPreferenceScopeKey,
} from "@repo/api/src/types/grid-preferences";
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiAdapter } from "../../api/api-adapter";
import {
  GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS,
  GRID_PREFERENCE_WRITE_FAILED_MESSAGE,
} from "../use-grid-preference-remote";
import {
  type Call,
  createHeldReadTransport,
  createTransport,
  foundBody,
  jsonResponse,
  LOCAL_VIEW,
  missingBody,
  renderMovableRemote,
  renderRemote,
  SERVER_VIEW,
  STORAGE_KEY,
  storedBody,
  writes,
} from "./grid-preference-remote.test-harness";

const toastCalls = vi.hoisted(() => ({
  error: [] as string[],
  info: [] as string[],
}));
vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: {
    error: (message: string) => toastCalls.error.push(message),
    info: (message: string) => toastCalls.info.push(message),
  },
}));

beforeEach(() => {
  localStorage.setItem(STORAGE_KEY, LOCAL_VIEW);
});

afterEach(() => {
  localStorage.clear();
  toastCalls.error.length = 0;
  toastCalls.info.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("hydration and import", () => {
  it("adopts the account's stored layout and imports nothing", async () => {
    const { adapter, calls } = createTransport(() => ({
      body: foundBody(SERVER_VIEW, 3),
      status: 200,
    }));

    const { result } = renderRemote(adapter);

    await waitFor(() =>
      expect(result.current.inbound?.serialized).toBe(
        JSON.stringify(SERVER_VIEW)
      )
    );
    expect(writes(calls)).toHaveLength(0);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(LOCAL_VIEW);
  });

  it("sends the full selector as the read query, never a partial one", async () => {
    const { adapter, calls } = createTransport(() => ({
      body: missingBody(),
      status: 200,
    }));

    renderRemote(adapter);

    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    const query = new URLSearchParams(calls[0].path.split("?")[1]);
    expect(Object.fromEntries(query)).toEqual({
      gridKey: GridPreferenceGridKey.Sessions,
      preferenceKind: GridPreferenceKind.ViewState,
      scopeKey: GridPreferenceScopeKey.Default,
    });
    expect(calls[0].path.startsWith(GRID_PREFERENCE_ROUTE)).toBe(true);
  });

  it("imports the local layout whole when the account holds none", async () => {
    const { adapter, calls } = createTransport((call) => ({
      body:
        call.method === "GET"
          ? missingBody()
          : storedBody(JSON.parse(LOCAL_VIEW), 1),
      status: 200,
    }));

    renderRemote(adapter);

    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0].body).toEqual({
      gridKey: GridPreferenceGridKey.Sessions,
      preferenceKind: GridPreferenceKind.ViewState,
      scopeKey: GridPreferenceScopeKey.Default,
      value: JSON.parse(LOCAL_VIEW),
    });
    expect(writes(calls)[0].body).not.toHaveProperty("expectedRevision");
    expect(localStorage.getItem(STORAGE_KEY)).toBe(LOCAL_VIEW);
  });

  it("is idempotent across two mounts: the second writes nothing", async () => {
    let stored: Record<string, unknown> | null = null;
    const { adapter, calls } = createTransport((call) => {
      if (call.method === "GET") {
        return {
          body: stored === null ? missingBody() : foundBody(stored, 1),
          status: 200,
        };
      }
      stored = (call.body as { value: Record<string, unknown> }).value;
      return { body: storedBody(stored, 1), status: 200 };
    });

    const first = renderRemote(adapter);
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    first.unmount();
    const afterImport = stored;

    renderRemote(adapter);
    await waitFor(() =>
      expect(calls.filter((c) => c.method === "GET")).toHaveLength(2)
    );

    expect(writes(calls)).toHaveLength(1);
    expect(stored).toEqual(afterImport);
  });

  it("leaves the row alone when the read never lands", async () => {
    const { adapter, calls } = createTransport(() => ({
      body: { error: "nope", success: false },
      status: 500,
    }));

    const { result } = renderRemote(adapter);

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(writes(calls)).toHaveLength(0);
    expect(result.current.inbound).toBeNull();
  });

  it("treats a response the contract does not describe as no answer", async () => {
    const { adapter, calls } = createTransport(() => ({
      body: { data: { status: "sideways" }, success: true },
      status: 200,
    }));

    const { result } = renderRemote(adapter);

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(writes(calls)).toHaveLength(0);
    expect(result.current.inbound).toBeNull();
  });

  it("skips the import when the local bytes are malformed", async () => {
    localStorage.setItem(STORAGE_KEY, "{not json");
    const { adapter, calls } = createTransport(() => ({
      body: missingBody(),
      status: 200,
    }));

    renderRemote(adapter);

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(writes(calls)).toHaveLength(0);
    expect(localStorage.getItem(STORAGE_KEY)).toBe("{not json");
  });
});

describe("the closed gate", () => {
  it("issues no request for a surface with no signed-in identity", async () => {
    const { adapter, calls } = createTransport(() => ({
      body: missingBody(),
      status: 200,
    }));

    renderRemote(adapter, { userId: null });
    await Promise.resolve();

    expect(calls).toHaveLength(0);
  });
});

describe("debounced publishing", () => {
  it("collapses a burst into one write carrying the last layout", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { adapter, calls } = createTransport((call) => ({
      body:
        call.method === "GET"
          ? foundBody(SERVER_VIEW, 3)
          : storedBody({ width: 3 }, 4),
      status: 200,
    }));

    const { result } = renderRemote(adapter);
    await vi.waitFor(() => expect(result.current.inbound).not.toBeNull());

    act(() => {
      result.current.publish(JSON.stringify({ width: 1 }));
      result.current.publish(JSON.stringify({ width: 2 }));
      result.current.publish(JSON.stringify({ width: 3 }));
    });
    expect(writes(calls)).toHaveLength(0);
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
      await Promise.resolve();
    });

    await vi.waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0].body).toMatchObject({
      expectedRevision: 3,
      value: { width: 3 },
    });
  });

  it("does not write back the layout it just adopted", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { adapter, calls } = createTransport(() => ({
      body: foundBody(SERVER_VIEW, 3),
      status: 200,
    }));

    const { result } = renderRemote(adapter);
    await vi.waitFor(() => expect(result.current.inbound).not.toBeNull());

    act(() =>
      result.current.publish(
        JSON.stringify({ sortKey: "name", sortDir: "asc" })
      )
    );
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
      await Promise.resolve();
    });

    expect(writes(calls)).toHaveLength(0);
  });
  it("sends a pending change when the surface unmounts inside the debounce", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { adapter, calls } = createTransport((call) => ({
      body:
        call.method === "GET"
          ? foundBody(SERVER_VIEW, 3)
          : storedBody({ width: 9 }, 4),
      status: 200,
    }));

    const { result, unmount } = renderRemote(adapter);
    await vi.waitFor(() => expect(result.current.inbound).not.toBeNull());

    act(() => result.current.publish(JSON.stringify({ width: 9 })));
    expect(writes(calls)).toHaveLength(0);
    unmount();

    await vi.waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0].body).toMatchObject({ value: { width: 9 } });
  });
});

describe("the write lifecycle", () => {
  it("holds a publish made before the account's copy has been read", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const held = createHeldReadTransport(storedBody({ sortKey: "local" }, 4));

    const { result } = renderMovableRemote(held.adapter, {
      userId: "user-1",
    });
    await vi.waitFor(() => expect(held.calls).toHaveLength(1));

    act(() => result.current.publish(JSON.stringify({ sortKey: "local" })));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS * 3);
      await Promise.resolve();
    });

    expect(writes(held.calls)).toHaveLength(0);

    await act(async () => {
      held.releaseRead(foundBody(SERVER_VIEW, 3));
      await Promise.resolve();
    });

    await vi.waitFor(() =>
      expect(result.current.inbound?.serialized).toBe(
        JSON.stringify(SERVER_VIEW)
      )
    );
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS * 3);
      await Promise.resolve();
    });
    expect(writes(held.calls)).toHaveLength(0);
  });

  it("serializes two writes, the second carrying the revision the first returned", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let releaseFirstWrite: (() => void) | null = null;
    let posts = 0;
    const calls: Call[] = [];
    const adapter: ApiAdapter = {
      fetch: (input, init) => {
        const method = init?.method ?? "GET";
        const url = new URL(String(input));
        calls.push({
          body:
            init?.body === undefined
              ? undefined
              : JSON.parse(String(init.body)),
          method,
          path: `${url.pathname}${url.search}`,
        });
        if (method === "GET") {
          return Promise.resolve(jsonResponse(200, foundBody(SERVER_VIEW, 3)));
        }
        posts += 1;
        if (posts === 1) {
          return new Promise<Response>((resolve) => {
            releaseFirstWrite = () =>
              resolve(jsonResponse(200, storedBody({ width: 1 }, 7)));
          });
        }
        return Promise.resolve(jsonResponse(200, storedBody({ width: 2 }, 8)));
      },
      resolveApiOrigin: () => "https://api.test",
    };

    const { result } = renderRemote(adapter);
    await vi.waitFor(() => expect(result.current.inbound).not.toBeNull());

    act(() => result.current.publish(JSON.stringify({ width: 1 })));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(writes(calls)).toHaveLength(1));

    act(() => result.current.publish(JSON.stringify({ width: 2 })));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    expect(writes(calls)).toHaveLength(1);

    await act(async () => {
      releaseFirstWrite?.();
      await Promise.resolve();
    });

    await vi.waitFor(() => expect(writes(calls)).toHaveLength(2));
    expect(writes(calls)[0].body).toMatchObject({
      expectedRevision: 3,
      value: { width: 1 },
    });
    expect(writes(calls)[1].body).toMatchObject({
      expectedRevision: 7,
      value: { width: 2 },
    });
    expect(toastCalls.error).toHaveLength(0);
    expect(toastCalls.info).toHaveLength(0);
  });

  it("drops a pending write when the signed-in account changes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const identity = { userId: "user-1" as string | null };
    const { adapter, calls } = createTransport((call) => ({
      body:
        call.method === "GET"
          ? foundBody(SERVER_VIEW, 3)
          : storedBody({ width: 1 }, 4),
      status: 200,
    }));

    const { result, rerender } = renderMovableRemote(adapter, identity);
    await vi.waitFor(() => expect(result.current.inbound).not.toBeNull());

    act(() => result.current.publish(JSON.stringify({ width: 1 })));
    identity.userId = "user-2";
    act(() => rerender());
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS * 3);
      await Promise.resolve();
    });

    await vi.waitFor(() =>
      expect(calls.filter((call) => call.method === "GET")).toHaveLength(2)
    );
    expect(writes(calls)).toHaveLength(0);
  });
});

describe("what counts as a different row", () => {
  it("keeps the row through a client rebuilt by a token refresh", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const identity = { userId: "user-1" as string | null };
    const { adapter, calls } = createTransport((call) => ({
      body:
        call.method === "GET"
          ? foundBody(SERVER_VIEW, 3)
          : storedBody({ width: 1 }, 4),
      status: 200,
    }));

    const { result, rerender } = renderMovableRemote(adapter, identity);
    await vi.waitFor(() => expect(result.current.inbound).not.toBeNull());

    act(() => result.current.publish(JSON.stringify({ width: 1 })));
    act(() => rerender());
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS * 3);
      await Promise.resolve();
    });

    await vi.waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0].body).toMatchObject({
      expectedRevision: 3,
      value: { width: 1 },
    });
    expect(calls.filter((call) => call.method === "GET")).toHaveLength(1);
  });

  it("treats an organization switch as a different row", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const identity = {
      orgId: "org-1",
      userId: "user-1" as string | null,
    };
    const { adapter, calls } = createTransport((call) => ({
      body:
        call.method === "GET"
          ? foundBody(SERVER_VIEW, 3)
          : storedBody({ width: 1 }, 4),
      status: 200,
    }));

    const { result, rerender } = renderMovableRemote(adapter, identity);
    await vi.waitFor(() => expect(result.current.inbound).not.toBeNull());

    act(() => result.current.publish(JSON.stringify({ width: 1 })));
    identity.orgId = "org-2";
    act(() => rerender());
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS * 3);
      await Promise.resolve();
    });

    await vi.waitFor(() =>
      expect(calls.filter((call) => call.method === "GET")).toHaveLength(2)
    );
    expect(writes(calls)).toHaveLength(0);
  });
});

describe("recovering a read that never landed", () => {
  it("retries the read on the next publish, then sends the held change", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.removeItem(STORAGE_KEY);
    let readLands = false;
    const { adapter, calls } = createTransport((call) => {
      if (call.method === "GET") {
        return readLands
          ? { body: missingBody(), status: 200 }
          : { body: { error: "offline", success: false }, status: 503 };
      }
      return { body: storedBody({ width: 2 }, 1), status: 200 };
    });

    const { result } = renderMovableRemote(adapter, {
      userId: "user-1",
    });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(writes(calls)).toHaveLength(0);

    readLands = true;
    act(() => result.current.publish(JSON.stringify({ width: 2 })));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS * 3);
      await Promise.resolve();
    });

    await vi.waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(calls.filter((call) => call.method === "GET")).toHaveLength(2);
    expect(writes(calls)[0].body).toMatchObject({ value: { width: 2 } });
    expect(writes(calls)[0].body).not.toHaveProperty("expectedRevision");
  });

  it("says the account copy did not save when the retry fails too", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { adapter, calls } = createTransport(() => ({
      body: { error: "offline", success: false },
      status: 503,
    }));

    const { result } = renderMovableRemote(adapter, {
      userId: "user-1",
    });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(toastCalls.error).toHaveLength(0);

    act(() => result.current.publish(JSON.stringify({ width: 3 })));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS * 3);
      await Promise.resolve();
    });

    await vi.waitFor(() =>
      expect(toastCalls.error).toEqual([GRID_PREFERENCE_WRITE_FAILED_MESSAGE])
    );
    expect(calls.filter((call) => call.method === "GET")).toHaveLength(2);
    expect(writes(calls)).toHaveLength(0);
    expect(result.current.inbound).toBeNull();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(LOCAL_VIEW);
  });
});

describe("honest rollback", () => {
  it("puts the last confirmed layout back and says so when a write fails", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { adapter } = createTransport((call) =>
      call.method === "GET"
        ? { body: foundBody(SERVER_VIEW, 3), status: 200 }
        : { body: { error: "boom", success: false }, status: 500 }
    );

    const { result } = renderRemote(adapter);
    await vi.waitFor(() => expect(result.current.inbound).not.toBeNull());
    const adoptedSeq = result.current.inbound?.seq ?? 0;

    act(() => result.current.publish(JSON.stringify({ sortKey: "date" })));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
      await Promise.resolve();
    });

    await vi.waitFor(() =>
      expect(result.current.inbound?.seq).toBeGreaterThan(adoptedSeq)
    );
    expect(result.current.inbound?.serialized).toBe(
      JSON.stringify(SERVER_VIEW)
    );
    expect(toastCalls.error).toHaveLength(1);
  });

  it("keeps the local choice and reports the failure when nothing was ever confirmed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { adapter, calls } = createTransport((call) =>
      call.method === "GET"
        ? { body: missingBody(), status: 200 }
        : { body: { error: "boom", success: false }, status: 500 }
    );

    const { result } = renderRemote(adapter);
    await vi.waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(toastCalls.error).toHaveLength(0);

    act(() => result.current.publish(JSON.stringify({ sortKey: "date" })));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
      await Promise.resolve();
    });

    await vi.waitFor(() => expect(toastCalls.error).toHaveLength(1));
    expect(result.current.inbound).toBeNull();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(LOCAL_VIEW);
  });

  it("rolls back to the last CONFIRMED layout, not the one adopted on mount", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const accepted = { sortKey: "accepted" };
    let acceptNext = true;
    const { adapter } = createTransport((call) => {
      if (call.method === "GET") {
        return { body: foundBody(SERVER_VIEW, 3), status: 200 };
      }
      if (acceptNext) {
        acceptNext = false;
        return { body: storedBody(accepted, 4), status: 200 };
      }
      return { body: { error: "boom", success: false }, status: 500 };
    });

    const { result } = renderRemote(adapter);
    await vi.waitFor(() => expect(result.current.inbound).not.toBeNull());

    act(() => result.current.publish(JSON.stringify(accepted)));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(toastCalls.error).toHaveLength(0));

    act(() => result.current.publish(JSON.stringify({ sortKey: "rejected" })));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
      await Promise.resolve();
    });

    await vi.waitFor(() => expect(toastCalls.error).toHaveLength(1));
    expect(result.current.inbound?.serialized).toBe(JSON.stringify(accepted));
  });

  it("re-reads the authoritative row after a rejected write", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const remoteView = { sortKey: "elsewhere" };
    let reads = 0;
    const { adapter } = createTransport((call) => {
      if (call.method === "GET") {
        reads += 1;
        return {
          body: foundBody(
            reads === 1 ? SERVER_VIEW : remoteView,
            reads === 1 ? 3 : 9
          ),
          status: 200,
        };
      }
      return {
        body: {
          data: { code: "grid_preference_stale_revision" },
          error: "stale",
          success: false,
        },
        status: 409,
      };
    });

    const { result } = renderRemote(adapter);
    await vi.waitFor(() => expect(result.current.inbound).not.toBeNull());

    act(() => result.current.publish(JSON.stringify({ sortKey: "mine" })));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
      await Promise.resolve();
    });

    await vi.waitFor(() =>
      expect(result.current.inbound?.serialized).toBe(
        JSON.stringify(remoteView)
      )
    );
    expect(reads).toBe(2);
    expect(toastCalls.info).toHaveLength(1);
  });

  it("never re-imports the rejected layout when the row was deleted", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let reads = 0;
    const { adapter, calls } = createTransport((call) => {
      if (call.method === "GET") {
        reads += 1;
        return {
          body: reads === 1 ? foundBody(SERVER_VIEW, 3) : missingBody(),
          status: 200,
        };
      }
      return {
        body: {
          data: { code: "grid_preference_stale_revision" },
          error: "stale",
          success: false,
        },
        status: 409,
      };
    });

    const { result } = renderRemote(adapter);
    await vi.waitFor(() => expect(result.current.inbound).not.toBeNull());
    const adoptedSeq = result.current.inbound?.seq ?? 0;

    act(() => result.current.publish(JSON.stringify({ sortKey: "mine" })));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
      await Promise.resolve();
    });

    await vi.waitFor(() => expect(reads).toBe(2));
    await vi.waitFor(() =>
      expect(result.current.inbound?.seq).toBeGreaterThan(adoptedSeq)
    );
    expect(writes(calls)).toHaveLength(1);
    expect(result.current.inbound?.serialized).toBe(
      JSON.stringify(SERVER_VIEW)
    );
    expect(toastCalls.error).toHaveLength(1);
    expect(toastCalls.info).toHaveLength(0);
  });

  it("falls back to the last confirmed layout when the re-read fails too", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let reads = 0;
    const { adapter, calls } = createTransport((call) => {
      if (call.method === "GET") {
        reads += 1;
        return reads === 1
          ? { body: foundBody(SERVER_VIEW, 3), status: 200 }
          : { body: { error: "nope", success: false }, status: 500 };
      }
      return {
        body: {
          data: { code: "grid_preference_stale_revision" },
          error: "stale",
          success: false,
        },
        status: 409,
      };
    });

    const { result } = renderRemote(adapter);
    await vi.waitFor(() => expect(result.current.inbound).not.toBeNull());
    const adoptedSeq = result.current.inbound?.seq ?? 0;

    act(() => result.current.publish(JSON.stringify({ sortKey: "mine" })));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
      await Promise.resolve();
    });

    await vi.waitFor(() =>
      expect(result.current.inbound?.seq).toBeGreaterThan(adoptedSeq)
    );
    expect(result.current.inbound?.serialized).toBe(
      JSON.stringify(SERVER_VIEW)
    );
    expect(writes(calls)).toHaveLength(1);
    expect(toastCalls.error).toHaveLength(1);
  });
});
