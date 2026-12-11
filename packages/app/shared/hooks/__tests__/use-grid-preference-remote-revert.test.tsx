import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiAdapter } from "../../api/api-adapter";
import {
  GRID_PREFERENCE_CONFLICT_MESSAGE,
  GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS,
} from "../use-grid-preference-remote";
import {
  type Call,
  createTransport,
  foundBody,
  jsonResponse,
  LOCAL_VIEW,
  renderRemote,
  SERVER_VIEW,
  STORAGE_KEY,
  storedBody,
  writes,
} from "./grid-preference-remote.test-harness";

const toastCalls = vi.hoisted(() => ({ info: [] as string[] }));
vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: {
    error: vi.fn(),
    info: (message: string) => toastCalls.info.push(message),
  },
}));

const EDITED = { ...SERVER_VIEW, statuses: ["inactive"] };

beforeEach(() => {
  localStorage.setItem(STORAGE_KEY, LOCAL_VIEW);
});

afterEach(() => {
  localStorage.clear();
  toastCalls.info.length = 0;
  vi.useRealTimers();
});

describe("a change back to the stored layout", () => {
  it("replaces an edit still inside the debounce, so the edit is never sent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { adapter, calls } = createTransport((call) => ({
      body:
        call.method === "GET"
          ? foundBody(SERVER_VIEW, 3)
          : storedBody(EDITED, 4),
      status: 200,
    }));

    const { result } = renderRemote(adapter);
    await vi.waitFor(() => expect(result.current.inbound).not.toBeNull());

    act(() => {
      result.current.publish(JSON.stringify(EDITED));
      result.current.publish(JSON.stringify(SERVER_VIEW));
    });
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS * 3);
      await Promise.resolve();
    });

    expect(writes(calls)).toHaveLength(0);
  });

  it("is sent after an edit whose write was already out", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let releaseFirstWrite: (() => void) | null = null;
    const calls: Call[] = [];
    const adapter: ApiAdapter = {
      fetch: (input, init) => {
        const method = init?.method ?? "GET";
        const url = new URL(String(input));
        const body =
          init?.body === undefined ? undefined : JSON.parse(String(init.body));
        calls.push({ body, method, path: `${url.pathname}${url.search}` });
        if (method === "GET") {
          return Promise.resolve(jsonResponse(200, foundBody(SERVER_VIEW, 3)));
        }
        if (writes(calls).length === 1) {
          return new Promise<Response>((resolve) => {
            releaseFirstWrite = () =>
              resolve(jsonResponse(200, storedBody(EDITED, 7)));
          });
        }
        return Promise.resolve(jsonResponse(200, storedBody(SERVER_VIEW, 8)));
      },
      resolveApiOrigin: () => "https://api.test",
    };

    const { result } = renderRemote(adapter);
    await vi.waitFor(() => expect(result.current.inbound).not.toBeNull());

    act(() => result.current.publish(JSON.stringify(EDITED)));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(writes(calls)).toHaveLength(1));

    act(() => result.current.publish(JSON.stringify(SERVER_VIEW)));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    await act(async () => {
      releaseFirstWrite?.();
      await Promise.resolve();
    });

    await vi.waitFor(() => expect(writes(calls)).toHaveLength(2));
    expect(writes(calls)[1].body).toMatchObject({
      expectedRevision: 7,
      value: SERVER_VIEW,
    });
  });

  it("still recovers from a conflict on the edit it reverts", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const otherDevice = { ...SERVER_VIEW, sortKey: "elsewhere" };
    let releaseFirstWrite: (() => void) | null = null;
    let reads = 0;
    const calls: Call[] = [];
    const adapter: ApiAdapter = {
      fetch: (input, init) => {
        const method = init?.method ?? "GET";
        const url = new URL(String(input));
        const body =
          init?.body === undefined ? undefined : JSON.parse(String(init.body));
        calls.push({ body, method, path: `${url.pathname}${url.search}` });
        if (method === "GET") {
          reads += 1;
          return Promise.resolve(
            jsonResponse(
              200,
              reads === 1
                ? foundBody(SERVER_VIEW, 3)
                : foundBody(otherDevice, 4)
            )
          );
        }
        return new Promise<Response>((resolve) => {
          releaseFirstWrite = () =>
            resolve(
              jsonResponse(409, {
                data: { code: "grid_preference_stale_revision" },
                error: "stale",
                success: false,
              })
            );
        });
      },
      resolveApiOrigin: () => "https://api.test",
    };

    const { result } = renderRemote(adapter);
    await vi.waitFor(() => expect(result.current.inbound).not.toBeNull());

    act(() => result.current.publish(JSON.stringify(EDITED)));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(writes(calls)).toHaveLength(1));

    act(() => result.current.publish(JSON.stringify(SERVER_VIEW)));
    await act(async () => {
      vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    await act(async () => {
      releaseFirstWrite?.();
      await Promise.resolve();
    });

    await vi.waitFor(() =>
      expect(result.current.inbound?.serialized).toBe(
        JSON.stringify(otherDevice)
      )
    );
    expect(reads).toBe(2);
    expect(writes(calls)).toHaveLength(1);
    expect(toastCalls.info).toEqual([GRID_PREFERENCE_CONFLICT_MESSAGE]);
  });
});
