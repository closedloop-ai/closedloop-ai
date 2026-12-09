import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS } from "../use-grid-preference-remote";
import {
  createTransport,
  foundBody,
  LOCAL_VIEW,
  renderRemote,
  SERVER_VIEW,
  STORAGE_KEY,
  storedBody,
  writes,
} from "./grid-preference-remote.test-harness";

/**
 * ISS-14784: a sibling tab that reloads while this tab's edit is still inside
 * the publish debounce adopts the account copy from BEFORE that edit, and its
 * delivery rewrites the shared `localStorage` record. This tab adopts that
 * record cross-tab, so the edit leaves every screen while its queued write
 * still stores it on the account.
 */

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: vi.fn(), info: vi.fn() },
}));

const EDITED = { ...SERVER_VIEW, sortKey: "cost" };

beforeEach(() => {
  localStorage.setItem(STORAGE_KEY, LOCAL_VIEW);
});

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

async function storeEditWhileLocalHolds(localAtStore: string) {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const { adapter, calls } = createTransport((call) => ({
    body:
      call.method === "GET" ? foundBody(SERVER_VIEW, 3) : storedBody(EDITED, 4),
    status: 200,
  }));
  const { result } = renderRemote(adapter);
  await vi.waitFor(() => {
    if (result.current.inbound === null) {
      throw new Error("the account copy was not adopted");
    }
  });
  const adoptedSeq = result.current.inbound?.seq;

  act(() => result.current.publish(JSON.stringify(EDITED)));
  localStorage.setItem(STORAGE_KEY, localAtStore);
  await act(async () => {
    vi.advanceTimersByTime(GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS);
    await Promise.resolve();
  });
  await vi.waitFor(() => {
    if (writes(calls).length !== 1) {
      throw new Error("the edit was not written");
    }
  });
  return { adoptedSeq, result };
}

describe("a stored write the shared local record no longer holds", () => {
  it("is delivered back, so the screen and the sibling converge on it", async () => {
    const { adoptedSeq, result } = await storeEditWhileLocalHolds(
      JSON.stringify(SERVER_VIEW)
    );

    await vi.waitFor(() =>
      expect(result.current.inbound?.seq).not.toBe(adoptedSeq)
    );
    expect(JSON.parse(result.current.inbound?.serialized ?? "null")).toEqual(
      EDITED
    );
  });

  it("is not re-delivered when the local record already holds it", async () => {
    const { adoptedSeq, result } = await storeEditWhileLocalHolds(
      JSON.stringify(EDITED)
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.inbound?.seq).toBe(adoptedSeq);
  });
});
