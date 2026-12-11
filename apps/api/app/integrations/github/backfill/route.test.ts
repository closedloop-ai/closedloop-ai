import type { GitHubBackfillSummary } from "@repo/api/src/types/github";
import {
  GitHubBackfillMode,
  GitHubBackfillStatus,
} from "@repo/api/src/types/github";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runPostConnectBackfillMock = vi.fn();
const startPostConnectBackfillMock = vi.fn();
const getLatestBackfillSummaryMock = vi.fn();
const waitUntilMock = vi.fn();
const logErrorMock = vi.fn();

vi.mock("@vercel/functions", () => ({
  waitUntil: waitUntilMock,
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    error: logErrorMock,
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    flush: vi.fn(() => Promise.resolve()),
  },
}));

let authOrganizationId = "org-1";

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: Request) =>
      handler({ user: { organizationId: authOrganizationId } }, request),
}));

vi.mock("@/app/integrations/github/backfill-service", () => ({
  githubBackfillService: {
    getLatestBackfillSummary: getLatestBackfillSummaryMock,
    runPostConnectBackfill: runPostConnectBackfillMock,
    startPostConnectBackfill: startPostConnectBackfillMock,
  },
}));

const { GET, POST } = await import("./route");

const EMPTY_CONTEXT = { params: Promise.resolve({}) };
const NON_BLOCKING_ASSERTION_TIMEOUT_MS = 1000;
const BACKFILL_RETRY_COOLDOWN_SECONDS = 30;

describe("/integrations/github/backfill route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authOrganizationId = "org-1";
    runPostConnectBackfillMock.mockResolvedValue(
      backfillSummary({
        status: GitHubBackfillStatus.OwnerApprovalRequired,
        repositoryCount: 1,
        branchCount: 2,
        pullRequestCount: 3,
      })
    );
    getLatestBackfillSummaryMock.mockResolvedValue(
      backfillSummary({ status: GitHubBackfillStatus.NotStarted })
    );
    startPostConnectBackfillMock.mockResolvedValue({
      claimed: true,
      completion: Promise.resolve(
        backfillSummary({ status: GitHubBackfillStatus.Completed })
      ),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("POST runs a dry run on the request path and returns its summary", async () => {
    const response = await POST(
      backfillRequest({ repositoryLimit: 1 }),
      EMPTY_CONTEXT
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.summary.repositoryCount).toBe(1);
    expect(runPostConnectBackfillMock).toHaveBeenCalledWith({
      approvedForVisibleWrites: false,
      organizationId: "org-1",
      repositoryLimit: 1,
    });
    expect(waitUntilMock).not.toHaveBeenCalled();
  });

  it(
    "POST apply returns 202 without waiting for the sweep to finish",
    async () => {
      authOrganizationId = "org-non-blocking";
      startPostConnectBackfillMock.mockResolvedValue({
        claimed: true,
        completion: new Promise(() => undefined),
      });

      const response = await POST(
        backfillRequest({ mode: GitHubBackfillMode.Apply }),
        EMPTY_CONTEXT
      );
      const body = await response.json();

      expect(response.status).toBe(202);
      expect(body.data).toEqual({
        accepted: true,
        status: GitHubBackfillStatus.Running,
      });
      expect(waitUntilMock).toHaveBeenCalledTimes(1);
      expect(startPostConnectBackfillMock).toHaveBeenCalledWith(
        {
          approvedForVisibleWrites: true,
          organizationId: "org-non-blocking",
          repositoryLimit: undefined,
        },
        undefined
      );
    },
    NON_BLOCKING_ASSERTION_TIMEOUT_MS
  );

  it(
    "POST apply still returns 202 when the background sweep fails",
    async () => {
      authOrganizationId = "org-background-failure";
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
      startPostConnectBackfillMock.mockResolvedValue({
        claimed: true,
        completion: Promise.reject(new Error("provider down")),
      });

      const response = await POST(
        backfillRequest({ mode: GitHubBackfillMode.Apply }),
        EMPTY_CONTEXT
      );
      await waitUntilMock.mock.calls[0]?.[0];

      expect(response.status).toBe(202);
      expect(logErrorMock).toHaveBeenCalledWith(
        "github.backfill.background_run_failed",
        expect.objectContaining({ organizationId: "org-background-failure" })
      );

      const retried = await POST(
        backfillRequest({ mode: GitHubBackfillMode.Apply }),
        EMPTY_CONTEXT
      );

      expect(retried.status).toBe(429);
      expect(retried.headers.get("Retry-After")).toBe(
        String(BACKFILL_RETRY_COOLDOWN_SECONDS)
      );
      const retriedBody = await retried.json();
      expect(retriedBody.details.retryAfterSeconds).toBe(
        BACKFILL_RETRY_COOLDOWN_SECONDS
      );
    },
    NON_BLOCKING_ASSERTION_TIMEOUT_MS
  );

  it("rate-limits overlapping visible-write retries for the same organization", async () => {
    authOrganizationId = "org-retry-gate";
    let releaseBackfill: (() => void) | undefined;
    startPostConnectBackfillMock.mockResolvedValue({
      claimed: true,
      completion: new Promise((resolve) => {
        releaseBackfill = () =>
          resolve(backfillSummary({ status: GitHubBackfillStatus.Completed }));
      }),
    });

    const first = await POST(
      backfillRequest({ mode: GitHubBackfillMode.Apply }),
      EMPTY_CONTEXT
    );
    const second = await POST(
      backfillRequest({ mode: GitHubBackfillMode.Apply }),
      EMPTY_CONTEXT
    );

    expect(first.status).toBe(202);
    expect(second.status).toBe(429);
    expect(second.headers.get("Retry-After")).toBeTruthy();
    expect(startPostConnectBackfillMock).toHaveBeenCalledTimes(1);

    releaseBackfill?.();
    await waitUntilMock.mock.calls[0]?.[0];
  });

  it(
    "waits for the durable run claim before answering 202",
    async () => {
      authOrganizationId = "org-claim-ordering";
      let resolveClaim: (() => void) | undefined;
      startPostConnectBackfillMock.mockReturnValue(
        new Promise((resolve) => {
          resolveClaim = () =>
            resolve({ claimed: true, completion: Promise.resolve(null) });
        })
      );

      const pending = POST(
        backfillRequest({ mode: GitHubBackfillMode.Apply }),
        EMPTY_CONTEXT
      );
      await vi.waitFor(() =>
        expect(startPostConnectBackfillMock).toHaveBeenCalled()
      );

      let responded = false;
      pending.then(() => {
        responded = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(responded).toBe(false);

      resolveClaim?.();
      expect((await pending).status).toBe(202);
    },
    NON_BLOCKING_ASSERTION_TIMEOUT_MS
  );

  it("releases the retry gate when the durable claim throws", async () => {
    authOrganizationId = "org-claim-throws";
    startPostConnectBackfillMock.mockRejectedValue(new Error("db down"));

    const failed = await POST(
      backfillRequest({ mode: GitHubBackfillMode.Apply }),
      EMPTY_CONTEXT
    );
    expect(failed.status).toBe(500);

    const retried = await POST(
      backfillRequest({ mode: GitHubBackfillMode.Apply }),
      EMPTY_CONTEXT
    );

    expect(retried.status).toBe(429);
    const retryAfterSeconds = Number(retried.headers.get("Retry-After"));
    expect(retryAfterSeconds).toBeGreaterThan(0);
    expect(retryAfterSeconds).toBeLessThan(60);
  });

  it("reports running when another instance already holds the durable lease", async () => {
    authOrganizationId = "org-durable-contended";
    startPostConnectBackfillMock.mockResolvedValue({
      claimed: false,
      summary: backfillSummary({ status: GitHubBackfillStatus.Completed }),
    });

    const response = await POST(
      backfillRequest({ mode: GitHubBackfillMode.Apply }),
      EMPTY_CONTEXT
    );
    const body = await response.json();

    expect(response.status).toBe(202);
    expect(body.data.status).toBe(GitHubBackfillStatus.Running);
    expect(waitUntilMock).not.toHaveBeenCalled();
  });

  it("rejects request-body visible write approval", async () => {
    const response = await POST(
      backfillRequest({ approvedForVisibleWrites: true }),
      EMPTY_CONTEXT
    );

    expect(response.status).toBe(400);
    expect(runPostConnectBackfillMock).not.toHaveBeenCalled();
  });

  it("rejects unsupported request fields", async () => {
    const response = await POST(
      backfillRequest({ queueName: "hidden" }),
      EMPTY_CONTEXT
    );

    expect(response.status).toBe(400);
    expect(runPostConnectBackfillMock).not.toHaveBeenCalled();
  });

  it("GET returns the latest persisted summary without rerunning backfill", async () => {
    const response = await GET(
      new NextRequest("http://localhost:3002/integrations/github/backfill"),
      EMPTY_CONTEXT
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.summary.status).toBe(GitHubBackfillStatus.NotStarted);
    expect(getLatestBackfillSummaryMock).toHaveBeenCalledWith("org-1");
    expect(runPostConnectBackfillMock).not.toHaveBeenCalled();
  });

  it("GET reports summary failures with the backfill-specific error", async () => {
    getLatestBackfillSummaryMock.mockRejectedValueOnce(new Error("db down"));

    const response = await GET(
      new NextRequest("http://localhost:3002/integrations/github/backfill"),
      EMPTY_CONTEXT
    );
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.error).toBe("Failed to summarize GitHub backfill");
  });
});

function backfillRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest("http://localhost:3002/integrations/github/backfill", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

function backfillSummary(
  overrides: Partial<GitHubBackfillSummary>
): GitHubBackfillSummary {
  return {
    status: GitHubBackfillStatus.NotStarted,
    repositoryCount: 0,
    branchCount: 0,
    pullRequestCount: 0,
    branchProjectionChangeCount: 0,
    pullRequestProjectionChangeCount: 0,
    reviewDecisionProjectionChangeCount: 0,
    checkProjectionChangeCount: 0,
    issueCommentProjectionChangeCount: 0,
    reviewCommentProjectionChangeCount: 0,
    reviewThreadProjectionChangeCount: 0,
    reviewProjectionChangeCount: 0,
    statusCheckProjectionChangeCount: 0,
    skippedBranchCount: 0,
    dryRun: true,
    ownerApprovalRequired: true,
    failures: [],
    ...overrides,
  };
}
