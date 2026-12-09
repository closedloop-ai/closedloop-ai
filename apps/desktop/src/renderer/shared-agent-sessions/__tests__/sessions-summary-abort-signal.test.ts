import type {
  AgentSessionAnalytics,
  AgentSessionDetail,
  AgentSessionListResponse,
  AgentSessionUsageSummary,
} from "@repo/api/src/types/agent-session";
import { createHttpAgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { ApiError } from "@repo/app/shared/api/api-error";
import type { ApiRequestOptions } from "@repo/app/shared/api/api-timeout";
import { describe, expect, it, vi } from "vitest";
import {
  type CloudApiFetchRequest,
  type CloudApiFetchResult,
  DESKTOP_CLOUD_API_PLACEHOLDER_ORIGIN,
} from "../../../shared/cloud-api-fetch-contract";
import {
  emptySharedAgentSessionsListGroupsResult,
  emptySharedAgentSessionsListPageResult,
} from "../../../shared/shared-agent-sessions-contract";
import type { DesktopApi } from "../../types/desktop-api";
import { createDesktopCloudApiAdapter } from "../cloud-api-adapter";
import { createLocalAgentSessionsDataSource } from "../local-agent-sessions-data-source";

const LIST: AgentSessionListResponse = {
  items: [],
  total: 0,
  viewerScope: "self",
};
const USAGE = { totalSessions: 3 } as unknown as AgentSessionUsageSummary;
const ANALYTICS = { viewerScope: "self" } as unknown as AgentSessionAnalytics;
const DETAIL = { id: "session-1" } as unknown as AgentSessionDetail;
const ABORT_ERROR_NAME = "AbortError";

type AgentSessionsApi = DesktopApi["agentSessionsApi"];

function fakeDesktopApi(
  overrides: Partial<AgentSessionsApi> = {}
): Parameters<typeof createLocalAgentSessionsDataSource>[0] {
  return {
    agentSessionsApi: {
      list: vi.fn(async () => LIST),
      listPage: vi.fn(async () => emptySharedAgentSessionsListPageResult()),
      listGroups: vi.fn(async () => emptySharedAgentSessionsListGroupsResult()),
      detail: vi.fn(async () => DETAIL),
      usage: vi.fn(async () => USAGE),
      analytics: vi.fn(async () => ANALYTICS),
      pageData: vi.fn(async () => ({ list: LIST, usage: USAGE })),
      eventsPage: vi.fn(async () => null),
      ...overrides,
    },
  };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function rejectable() {
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<never>((_resolve, rejectFn) => {
    reject = rejectFn;
  });
  promise.catch(() => {});
  return { promise, reject };
}

async function rejectionOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (error) {
    return error;
  }
  throw new Error("expected the read to reject, but it resolved");
}

describe("desktop LOCAL summary reads honor the query's AbortSignal (ISS-7852)", () => {
  it("never reaches the IPC bridge when the range was superseded before the read started", async () => {
    const api = fakeDesktopApi();
    const source = createLocalAgentSessionsDataSource(api);
    const controller = new AbortController();
    controller.abort();

    const usageError = await rejectionOf(
      source.usage({ startDate: "7d" }, { signal: controller.signal })
    );
    const pageDataError = await rejectionOf(
      source.pageData({ startDate: "7d" }, { signal: controller.signal })
    );
    const analyticsError = await rejectionOf(
      source.analytics({ startDate: "7d" }, { signal: controller.signal })
    );

    expect((usageError as Error).name).toBe(ABORT_ERROR_NAME);
    expect((pageDataError as Error).name).toBe(ABORT_ERROR_NAME);
    expect((analyticsError as Error).name).toBe(ABORT_ERROR_NAME);
    expect(api.agentSessionsApi.usage).not.toHaveBeenCalled();
    expect(api.agentSessionsApi.pageData).not.toHaveBeenCalled();
    expect(api.agentSessionsApi.analytics).not.toHaveBeenCalled();
  });

  it("rejects as a cancellation — not a sanitized 500 — when superseded mid-read", async () => {
    const gate = deferred<AgentSessionUsageSummary>();
    const api = fakeDesktopApi({ usage: vi.fn(() => gate.promise) });
    const source = createLocalAgentSessionsDataSource(api);
    const controller = new AbortController();

    const read = source.usage(
      { startDate: "7d" },
      { signal: controller.signal }
    );
    expect(api.agentSessionsApi.usage).toHaveBeenCalledTimes(1);
    controller.abort();
    gate.resolve(USAGE);

    const error = await rejectionOf(read);
    expect((error as Error).name).toBe(ABORT_ERROR_NAME);
    expect(error).not.toBeInstanceOf(ApiError);
  });

  it("rejects the COMBINED read as a cancellation when superseded mid-read", async () => {
    const gate = deferred<{
      list: AgentSessionListResponse;
      usage: AgentSessionUsageSummary;
    }>();
    const api = fakeDesktopApi({ pageData: vi.fn(() => gate.promise) });
    const source = createLocalAgentSessionsDataSource(api);
    const controller = new AbortController();

    const read = source.pageData(
      { startDate: "7d" },
      { signal: controller.signal }
    );
    expect(api.agentSessionsApi.pageData).toHaveBeenCalledTimes(1);
    controller.abort();
    gate.resolve({ list: LIST, usage: USAGE });

    const error = await rejectionOf(read);
    expect((error as Error).name).toBe(ABORT_ERROR_NAME);
    expect(error).not.toBeInstanceOf(ApiError);
  });

  it("hands the local bridge no cancellation handle, so a superseded read is still paid for", async () => {
    const usageGate = deferred<AgentSessionUsageSummary>();
    const pageDataGate = deferred<{
      list: AgentSessionListResponse;
      usage: AgentSessionUsageSummary;
    }>();
    const usage = vi.fn(() => usageGate.promise);
    const pageData = vi.fn(() => pageDataGate.promise);
    const source = createLocalAgentSessionsDataSource(
      fakeDesktopApi({ usage, pageData })
    );
    const controller = new AbortController();

    const reads = [
      rejectionOf(
        source.usage({ startDate: "7d" }, { signal: controller.signal })
      ),
      rejectionOf(
        source.pageData({ startDate: "7d" }, { signal: controller.signal })
      ),
    ];
    expect(usage).toHaveBeenCalledTimes(1);
    expect(pageData).toHaveBeenCalledTimes(1);
    controller.abort();
    usageGate.resolve(USAGE);
    pageDataGate.resolve({ list: LIST, usage: USAGE });

    for (const error of await Promise.all(reads)) {
      expect((error as Error).name).toBe(ABORT_ERROR_NAME);
    }
    expect(usage.mock.calls[0]).toEqual([{ startDate: "7d" }]);
    expect(pageData.mock.calls[0]).toEqual([{ startDate: "7d" }]);
  });

  it("reports cancellation — not a sanitized 500 — when the usage IPC rejects after the abort", async () => {
    const failure = rejectable();
    const api = fakeDesktopApi({ usage: vi.fn(() => failure.promise) });
    const source = createLocalAgentSessionsDataSource(api);
    const controller = new AbortController();

    const read = source.usage(
      { startDate: "7d" },
      { signal: controller.signal }
    );
    controller.abort();
    failure.reject(new Error("sqlite read failed"));

    const error = await rejectionOf(read);
    expect((error as Error).name).toBe(ABORT_ERROR_NAME);
    expect(error).not.toBeInstanceOf(ApiError);
  });

  it("reports cancellation — not a sanitized 500 — when the pageData IPC rejects after the abort", async () => {
    const failure = rejectable();
    const api = fakeDesktopApi({ pageData: vi.fn(() => failure.promise) });
    const source = createLocalAgentSessionsDataSource(api);
    const controller = new AbortController();

    const read = source.pageData(
      { startDate: "7d" },
      { signal: controller.signal }
    );
    controller.abort();
    failure.reject(new Error("sqlite read failed"));

    const error = await rejectionOf(read);
    expect((error as Error).name).toBe(ABORT_ERROR_NAME);
    expect(error).not.toBeInstanceOf(ApiError);
  });

  it("rejects the ANALYTICS read as a cancellation when superseded mid-scan", async () => {
    const gate = deferred<AgentSessionAnalytics>();
    const api = fakeDesktopApi({ analytics: vi.fn(() => gate.promise) });
    const source = createLocalAgentSessionsDataSource(api);
    const controller = new AbortController();

    const read = source.analytics(
      { startDate: "7d" },
      { signal: controller.signal }
    );
    expect(api.agentSessionsApi.analytics).toHaveBeenCalledTimes(1);
    controller.abort();
    gate.resolve(ANALYTICS);

    const error = await rejectionOf(read);
    expect((error as Error).name).toBe(ABORT_ERROR_NAME);
    expect(error).not.toBeInstanceOf(ApiError);
  });

  it("reports cancellation — not a sanitized 500 — when the analytics IPC rejects after the abort", async () => {
    const failure = rejectable();
    const api = fakeDesktopApi({ analytics: vi.fn(() => failure.promise) });
    const source = createLocalAgentSessionsDataSource(api);
    const controller = new AbortController();

    const read = source.analytics(
      { startDate: "7d" },
      { signal: controller.signal }
    );
    controller.abort();
    failure.reject(new Error("sqlite read failed"));

    const error = await rejectionOf(read);
    expect((error as Error).name).toBe(ABORT_ERROR_NAME);
    expect(error).not.toBeInstanceOf(ApiError);
  });

  it("still sanitizes a genuine analytics failure when nothing was superseded", async () => {
    const api = fakeDesktopApi({
      analytics: vi.fn(() => Promise.reject(new Error("sqlite read failed"))),
    });
    const source = createLocalAgentSessionsDataSource(api);
    const controller = new AbortController();

    const error = await rejectionOf(
      source.analytics({ startDate: "7d" }, { signal: controller.signal })
    );

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(500);
  });

  it("still sanitizes a genuine source failure when nothing was superseded", async () => {
    const api = fakeDesktopApi({
      usage: vi.fn(() => Promise.reject(new Error("sqlite read failed"))),
    });
    const source = createLocalAgentSessionsDataSource(api);
    const controller = new AbortController();

    const error = await rejectionOf(
      source.usage({ startDate: "7d" }, { signal: controller.signal })
    );

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(500);
  });

  it("still resolves for a caller that passes no signal", async () => {
    const source = createLocalAgentSessionsDataSource(fakeDesktopApi());

    await expect(source.usage({ startDate: "7d" })).resolves.toBe(USAGE);
    await expect(source.pageData({ startDate: "7d" })).resolves.toMatchObject({
      usage: USAGE,
    });
    await expect(source.analytics({ startDate: "7d" })).resolves.toBe(
      ANALYTICS
    );
  });
});

describe("the desktop CLOUD bridge safely ignores an abort (ISS-7852)", () => {
  it("settles the bridged read after the caller's signal fires", async () => {
    const gate = deferred<CloudApiFetchResult>();
    const cloudApiFetch = vi.fn(
      (_request: CloudApiFetchRequest) => gate.promise
    );
    const adapter = createDesktopCloudApiAdapter({
      cloudApiFetch,
    } as unknown as DesktopApi);
    const doFetch = adapter.fetch;
    if (!doFetch) {
      throw new Error(
        "the desktop adapter must provide a fetch implementation"
      );
    }
    const controller = new AbortController();
    const init: ApiRequestOptions = {
      method: "GET",
      signal: controller.signal,
    };

    const inFlight = doFetch(
      `${DESKTOP_CLOUD_API_PLACEHOLDER_ORIGIN}/agent-sessions/usage?startDate=7d`,
      init
    );
    controller.abort();
    gate.resolve({
      kind: "response",
      status: 200,
      statusText: "OK",
      headers: [["content-type", "application/json"]],
      bodyText: JSON.stringify({ success: true, data: { totalSessions: 3 } }),
    });

    const response = await inFlight;
    expect(response.status).toBe(200);
    expect(cloudApiFetch).toHaveBeenCalledTimes(1);
    const request = cloudApiFetch.mock.calls[0]?.[0];
    expect(request).not.toHaveProperty("signal");
    expect(request?.path).toBe("/agent-sessions/usage?startDate=7d");
  });
});

describe("desktop sources report that a cancellation cannot reach the work (ISS-9741)", () => {
  it("declares the LOCAL source unable to cancel an in-flight read", () => {
    const source = createLocalAgentSessionsDataSource(fakeDesktopApi());

    expect(source.cancelsInFlightReads).toBe(false);
  });

  it("declares the CLOUD adapter unable to honor an abort signal", () => {
    const adapter = createDesktopCloudApiAdapter({
      cloudApiFetch: vi.fn(),
    } as unknown as DesktopApi);

    expect(adapter.honorsAbortSignal).toBe(false);
  });

  it("carries the adapter's answer through the http source desktop cloud mode builds", () => {
    const overCloudBridge = createHttpAgentSessionsDataSource({
      get: () => pendingForever(),
      honorsAbortSignal: false,
    });
    const overRealFetch = createHttpAgentSessionsDataSource({
      get: () => pendingForever(),
    });

    expect(overCloudBridge.cancelsInFlightReads).toBe(false);
    expect(overRealFetch.cancelsInFlightReads).toBe(true);
  });
});

function pendingForever<T>(): Promise<T> {
  return new Promise<T>(() => {});
}
