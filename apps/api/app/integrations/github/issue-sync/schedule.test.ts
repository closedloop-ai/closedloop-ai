import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  pending: [] as Promise<unknown>[],
  run: vi.fn(async (_organizationId: string) => undefined),
  enrollRepositories: vi.fn(async (_organizationId: string) => true),
  logError: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock("@vercel/functions", () => ({
  waitUntil: (promise: Promise<unknown>) => {
    h.pending.push(promise);
  },
}));

vi.mock("@repo/observability/log", () => ({
  log: { error: h.logError, warn: h.logWarn },
}));

vi.mock("./worker", () => ({
  githubIssueSyncWorker: { run: h.run },
}));

vi.mock("./service", () => ({
  githubIssueSyncService: { enrollRepositories: h.enrollRepositories },
}));

import { registerGitHubIssueSyncRuntime } from "./runtime";
import {
  GITHUB_ISSUE_SYNC_RUNTIME_UNREGISTERED_EVENT,
  scheduleGitHubIssueSync,
  scheduleGitHubRepositoryEnrollment,
} from "./schedule";

const ORG_ID = "org-1";

async function drain() {
  await Promise.all(h.pending.splice(0));
}

const RUNTIME_SLOT = Symbol.for("closedloop.api.githubIssueSyncRuntime");

function clearRuntime() {
  Reflect.deleteProperty(globalThis, RUNTIME_SLOT);
}

beforeEach(() => {
  registerGitHubIssueSyncRuntime();
});

afterEach(() => {
  clearRuntime();
  vi.clearAllMocks();
  h.pending.length = 0;
});

describe("scheduleGitHubIssueSync", () => {
  it("drains the organization's queue inside waitUntil", async () => {
    scheduleGitHubIssueSync(ORG_ID);
    expect(h.pending).toHaveLength(1);
    await drain();
    expect(h.run).toHaveBeenCalledExactlyOnceWith(ORG_ID);
    expect(h.logError).not.toHaveBeenCalled();
  });

  it("logs a failed drain instead of rejecting", async () => {
    h.run.mockRejectedValueOnce(new Error("boom"));
    scheduleGitHubIssueSync(ORG_ID);
    await drain();
    expect(h.logError).toHaveBeenCalledWith(
      "[github-issue-sync] Immediate drain failed; durable retry retained",
      expect.objectContaining({ organizationId: ORG_ID })
    );
  });
});

describe("scheduleGitHubRepositoryEnrollment", () => {
  it("drains after enrollment enables sync", async () => {
    scheduleGitHubRepositoryEnrollment(ORG_ID);
    await drain();
    expect(h.enrollRepositories).toHaveBeenCalledExactlyOnceWith(ORG_ID);
    expect(h.run).toHaveBeenCalledExactlyOnceWith(ORG_ID);
  });

  it("does not drain when enrollment leaves sync disabled", async () => {
    h.enrollRepositories.mockResolvedValueOnce(false);
    scheduleGitHubRepositoryEnrollment(ORG_ID);
    await drain();
    expect(h.run).not.toHaveBeenCalled();
  });

  it("logs a failed enrollment instead of rejecting", async () => {
    h.enrollRepositories.mockRejectedValueOnce(new Error("boom"));
    scheduleGitHubRepositoryEnrollment(ORG_ID);
    await drain();
    expect(h.run).not.toHaveBeenCalled();
    expect(h.logError).toHaveBeenCalledWith(
      "[github-issue-sync] Repository enrollment failed; recovery retained",
      expect.objectContaining({ organizationId: ORG_ID })
    );
  });
});

describe("an unregistered sync runtime", () => {
  it.each([
    ["drain", scheduleGitHubIssueSync],
    ["enrollment", scheduleGitHubRepositoryEnrollment],
  ])("warns and leaves the %s to durable recovery", (_name, schedule) => {
    clearRuntime();
    schedule(ORG_ID);
    expect(h.pending).toHaveLength(0);
    expect(h.run).not.toHaveBeenCalled();
    expect(h.enrollRepositories).not.toHaveBeenCalled();
    expect(h.logWarn).toHaveBeenCalledWith(
      GITHUB_ISSUE_SYNC_RUNTIME_UNREGISTERED_EVENT,
      { level: "warn", status: "warn", organizationId: ORG_ID }
    );
  });
});
