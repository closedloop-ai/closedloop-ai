import type { AgentSessionAnalytics } from "@repo/api/src/types/agent-session";
import { describe, expect, it, vi } from "vitest";
import type {
  SharedAgentSessionsCancelReadResult,
  SharedAgentSessionsQuery,
} from "../../../shared/shared-agent-sessions-contract";
import type { DesktopApi } from "../../types/desktop-api";
import { createLocalAgentSessionsDataSource } from "../local-agent-sessions-data-source";

const ANALYTICS = {} as AgentSessionAnalytics;
const CANCELLED: SharedAgentSessionsCancelReadResult = { requested: true };

describe("desktop local source relays an abort as a cancellation token", () => {
  it("cancels the SAME token the in-flight read carried", async () => {
    const gate = deferred<AgentSessionAnalytics>();
    const analytics = vi.fn(
      (_request?: SharedAgentSessionsQuery) => gate.promise
    );
    const cancelRead = vi.fn(() => Promise.resolve(CANCELLED));
    const source = createLocalAgentSessionsDataSource(
      desktopApiDouble({ analytics, cancelRead })
    );
    const controller = new AbortController();

    const read = source.analytics({}, { signal: controller.signal });
    const sentToken = (
      analytics.mock.calls[0]?.[0] as { cancellationToken?: string } | undefined
    )?.cancellationToken;
    controller.abort();
    gate.reject(new Error("db-host read abandoned"));
    await expect(read).rejects.toThrow();

    expect(sentToken).toEqual(expect.any(String));
    expect(cancelRead).toHaveBeenCalledWith(sentToken);
  });

  it("reports it can cancel, and stops listening once the read settles", async () => {
    const cancelRead = vi.fn(() => Promise.resolve(CANCELLED));
    const source = createLocalAgentSessionsDataSource(
      desktopApiDouble({
        analytics: () => Promise.resolve(ANALYTICS),
        cancelRead,
      })
    );
    const controller = new AbortController();

    expect(source.cancelsInFlightReads).toBe(true);
    await source.analytics({}, { signal: controller.signal });
    controller.abort();

    expect(cancelRead).not.toHaveBeenCalled();
  });

  it("still rejects as a cancellation when the cancel bridge itself fails", async () => {
    const gate = deferred<AgentSessionAnalytics>();
    const cancelRead = vi.fn(() =>
      Promise.reject(new Error("No handler registered"))
    );
    const source = createLocalAgentSessionsDataSource(
      desktopApiDouble({ analytics: () => gate.promise, cancelRead })
    );
    const controller = new AbortController();

    const read = source.analytics({}, { signal: controller.signal });
    controller.abort();
    gate.reject(new Error("db-host read abandoned"));

    await expect(read).rejects.toThrow();
    expect(cancelRead).toHaveBeenCalledTimes(1);
  });
});

describe("a preload without the cancel bridge behaves exactly as it did before", () => {
  it("declares it cannot cancel and sends no token", async () => {
    const analytics = vi.fn((_request?: SharedAgentSessionsQuery) =>
      Promise.resolve(ANALYTICS)
    );
    const source = createLocalAgentSessionsDataSource(
      desktopApiDouble({ analytics })
    );
    const controller = new AbortController();

    expect(source.cancelsInFlightReads).toBe(false);
    await source.analytics({}, { signal: controller.signal });

    expect(analytics.mock.calls[0]?.[0]).not.toHaveProperty(
      "cancellationToken"
    );
  });
});

type AnalyticsBridge = (
  request?: SharedAgentSessionsQuery
) => Promise<AgentSessionAnalytics>;
type CancelBridge = (
  token?: string
) => Promise<SharedAgentSessionsCancelReadResult>;

function desktopApiDouble(bridges: {
  analytics: AnalyticsBridge;
  cancelRead?: CancelBridge;
}): Pick<DesktopApi, "agentSessionsApi"> {
  return {
    agentSessionsApi: {
      analytics: bridges.analytics,
      ...(bridges.cancelRead ? { cancelRead: bridges.cancelRead } : {}),
    },
  } as unknown as Pick<DesktopApi, "agentSessionsApi">;
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
} {
  let resolve: (value: T) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<T>((resolveFn, rejectFn) => {
    resolve = resolveFn;
    reject = rejectFn;
  });
  promise.catch(() => {});
  return { promise, resolve, reject };
}
