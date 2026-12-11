import { act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createTransport,
  foundBody,
  renderRemote,
  SERVER_VIEW,
  storedBody,
  writes,
} from "./grid-preference-remote.test-harness";

/**
 * ISS-13913: a reload or a closed tab runs no React cleanup, so an edit still
 * inside the publish debounce never reached the account, and the next mount's
 * adopt-the-server rule replaced it — a Branches band collapsed just before a
 * reload came back open.
 */

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: vi.fn(), info: vi.fn() },
}));

const EDITED = { ...SERVER_VIEW, sortKey: "cost" };

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

async function renderAdoptedWithPendingEdit() {
  vi.useFakeTimers({ shouldAdvanceTime: false });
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
  act(() => result.current.publish(JSON.stringify(EDITED)));
  return { calls };
}

describe("an edit still inside the publish debounce when the page goes away", () => {
  it("is written on pagehide, before the debounce elapses, with keepalive", async () => {
    const { calls } = await renderAdoptedWithPendingEdit();

    act(() => {
      globalThis.window.dispatchEvent(new Event("pagehide"));
    });

    await vi.waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toMatchObject({
      body: { expectedRevision: 3, value: EDITED },
      keepalive: true,
    });
  });

  it("stays debounced while the page stays", async () => {
    const { calls } = await renderAdoptedWithPendingEdit();
    await act(async () => {
      await Promise.resolve();
    });

    expect(writes(calls)).toHaveLength(0);
  });
});
