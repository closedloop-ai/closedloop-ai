import type { GitHubSyncRequest } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubSyncWorkKind } from "./work-kind";

const mocks = vi.hoisted(() => ({
  db: {
    gitHubIssueSyncConfig: { findUnique: vi.fn() },
    gitHubSyncRequest: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
      upsert: vi.fn(),
    },
    gitHubIssueMirror: { updateMany: vi.fn() },
    gitHubProjectMirror: { updateMany: vi.fn() },
    gitHubIssueSyncRepository: { updateMany: vi.fn() },
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
  },
  inTransaction: vi.fn(() => false),
  commit: vi.fn(async () => undefined),
}));
vi.mock("@repo/database", async (original) => ({
  ...(await original<object>()),
  withDb: Object.assign(
    (fn: (db: typeof mocks.db) => unknown) => fn(mocks.db),
    {
      tx: async (fn: (db: typeof mocks.db) => unknown) => {
        const result = await fn(mocks.db);
        await mocks.commit();
        return result;
      },
      inTransaction: mocks.inTransaction,
    }
  ),
}));

import {
  type GitHubSyncAttempt,
  githubSyncRequestQueue,
} from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const organizationId = "01900000-0000-7000-8000-000000000001";
const claim = {
  id: "01900000-0000-7000-8000-000000000002",
  organizationId,
  subjectKey: "repository",
  operationKey: "issue:1",
  kind: GitHubSyncWorkKind.Issue,
  actorId: null,
  payload: {},
  attempts: 2,
  nextAttemptAt: new Date(),
  claimedAt: new Date(),
  claimGeneration: 3,
  lastError: null,
  createdAt: new Date(),
  updatedAt: new Date(),
} satisfies GitHubSyncRequest;

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.db.gitHubIssueSyncConfig.findUnique.mockResolvedValue({
    enabled: true,
  });
  mocks.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  mocks.db.$queryRaw.mockResolvedValue([{ acquired: true }]);
});

describe("durable GitHub sync ownership", () => {
  it("does not claim work after admin disables sync", async () => {
    mocks.db.gitHubIssueSyncConfig.findUnique.mockResolvedValue({
      enabled: false,
    });
    expect(await githubSyncRequestQueue.claim(organizationId)).toBeNull();
    expect(mocks.db.gitHubSyncRequest.findMany).not.toHaveBeenCalled();
  });
  it("does not overlap an active claim for the same subject", async () => {
    mocks.db.gitHubSyncRequest.findMany.mockResolvedValue([claim]);
    mocks.db.gitHubSyncRequest.findFirst.mockResolvedValue(claim);
    expect(await githubSyncRequestQueue.claim(organizationId)).toBeNull();
    expect(mocks.db.gitHubSyncRequest.updateMany).not.toHaveBeenCalled();
  });
  it("reclaims expired work by advancing its fenced generation", async () => {
    mocks.db.gitHubSyncRequest.findMany.mockResolvedValue([claim]);
    mocks.db.gitHubSyncRequest.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...claim, claimGeneration: 4 });
    mocks.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
    const result = await githubSyncRequestQueue.claim(organizationId);
    expect(result?.claimGeneration).toBe(4);
    expect(mocks.db.gitHubSyncRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: claim.id,
          organizationId,
          claimGeneration: 3,
          OR: expect.any(Array),
        }),
        data: expect.objectContaining({ claimGeneration: { increment: 1 } }),
      })
    );
  });
  it("cannot let an expired worker delete a successor's intent", async () => {
    await githubSyncRequestQueue.settle(claim);
    expect(mocks.db.gitHubSyncRequest.deleteMany).toHaveBeenCalledWith({
      where: { id: claim.id, organizationId, claimGeneration: 3 },
    });
  });
  it("persists provider retry windows across process restarts", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubProviderResultStatus.ProviderRateLimit,
      120
    );
    expect(mocks.db.gitHubSyncRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: claim.id, organizationId, claimGeneration: 3 },
        data: {
          claimedAt: null,
          lastError: GitHubProviderResultStatus.ProviderRateLimit,
          nextAttemptAt: new Date("2026-12-03T12:02:00Z"),
        },
      })
    );
  });
});

describe("failure streaks", () => {
  it("resets the streak when an attempt completes", async () => {
    await githubSyncRequestQueue.completeAttempt({ ...claim });
    expect(mocks.db.gitHubSyncRequest.updateMany).toHaveBeenCalledWith({
      where: { id: claim.id, organizationId, attempts: { gt: 0 } },
      data: { attempts: 0 },
    });
  });
  it("reports a reschedule of the attempted claim, even through a copy of it", async () => {
    const outcomes: GitHubSyncAttempt[] = [];
    await githubSyncRequestQueue.runAttempt(claim, async (attempt) => {
      await githubSyncRequestQueue.reschedule(
        { ...claim },
        GitHubProviderResultStatus.ProviderUnavailable
      );
      outcomes.push({ ...attempt });
    });
    expect(outcomes).toEqual([
      { claimId: claim.id, rescheduled: true, failureRecorded: true },
    ]);
  });
  it("reports a pending wait as rescheduled without a recorded failure", async () => {
    const outcomes: GitHubSyncAttempt[] = [];
    await githubSyncRequestQueue.runAttempt(claim, async (attempt) => {
      await githubSyncRequestQueue.reschedule(
        { ...claim },
        GitHubSyncRequestReason.HistoricalImportPending,
        60
      );
      outcomes.push({ ...attempt });
    });
    expect(outcomes).toEqual([
      { claimId: claim.id, rescheduled: true, failureRecorded: false },
    ]);
  });
  it("leaves the fallback armed when the failure record rolls back", async () => {
    const outcomes: GitHubSyncAttempt[] = [];
    mocks.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
    mocks.commit.mockRejectedValueOnce(new Error("serialization failure"));
    await githubSyncRequestQueue.runAttempt(claim, async (attempt) => {
      await githubSyncRequestQueue
        .reschedule(
          { ...claim },
          GitHubProviderResultStatus.ProviderUnavailable
        )
        .catch(() => undefined);
      outcomes.push({ ...attempt });
    });
    expect(outcomes).toEqual([
      { claimId: claim.id, rescheduled: true, failureRecorded: false },
    ]);
  });
  it("leaves the fallback armed when the reschedule joins an outer transaction", async () => {
    const outcomes: GitHubSyncAttempt[] = [];
    mocks.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
    mocks.inTransaction.mockReturnValue(true);
    await githubSyncRequestQueue.runAttempt(claim, async (attempt) => {
      await githubSyncRequestQueue.reschedule(
        { ...claim },
        GitHubProviderResultStatus.ProviderUnavailable
      );
      outcomes.push({ ...attempt });
    });
    expect(outcomes).toEqual([
      { claimId: claim.id, rescheduled: true, failureRecorded: false },
    ]);
  });
  it("does not attribute another request's reschedule to the attempt", async () => {
    const outcomes: GitHubSyncAttempt[] = [];
    await githubSyncRequestQueue.runAttempt(claim, async (attempt) => {
      await githubSyncRequestQueue.reschedule(
        { ...claim, id: "other" },
        GitHubProviderResultStatus.ProviderUnavailable
      );
      outcomes.push({ ...attempt });
    });
    expect(outcomes).toEqual([
      { claimId: claim.id, rescheduled: false, failureRecorded: false },
    ]);
  });
  it("does not count a pending wait toward the failure streak", async () => {
    await githubSyncRequestQueue.reschedule(
      { ...claim },
      GitHubSyncRequestReason.HistoricalImportPending,
      60
    );
    expect(mocks.db.gitHubSyncRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ attempts: 0 }),
      })
    );
    expect(mocks.db.gitHubSyncRequest.upsert).not.toHaveBeenCalled();
  });
  it("notifies admins again for the same reason after an intervening success", async () => {
    const first = { ...claim, attempts: 3, claimGeneration: 10 };
    await githubSyncRequestQueue.reschedule(
      first,
      GitHubProviderResultStatus.ProviderUnavailable
    );
    const retried = { ...claim, attempts: 4, claimGeneration: 11 };
    await githubSyncRequestQueue.reschedule(
      retried,
      GitHubProviderResultStatus.ProviderUnavailable
    );
    const afterSuccess = { ...claim, attempts: 3, claimGeneration: 14 };
    await githubSyncRequestQueue.reschedule(
      afterSuccess,
      GitHubProviderResultStatus.ProviderUnavailable
    );
    const keys = mocks.db.gitHubSyncRequest.upsert.mock.calls.map(
      ([call]) => call.create.operationKey
    );
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
  });
});

describe("failure policy", () => {
  const artifactId = "01900000-0000-7000-8000-000000000003";
  const projectId = "01900000-0000-7000-8000-000000000004";
  function notificationPayload() {
    return mocks.db.gitHubSyncRequest.upsert.mock.calls[0][0].create.payload;
  }
  it("targets a command's artifact without marking mirrors for a command outside a Project", async () => {
    await githubSyncRequestQueue.reschedule(
      { ...claim, attempts: 3, payload: { command: { artifactId } } },
      GitHubProviderResultStatus.ProviderUnavailable
    );
    expect(notificationPayload()).toMatchObject({ artifactId });
    expect(mocks.db.gitHubIssueMirror.updateMany).not.toHaveBeenCalled();
    expect(mocks.db.gitHubProjectMirror.updateMany).not.toHaveBeenCalled();
  });
  it("marks the issue and Project mirrors named by the payload", async () => {
    await githubSyncRequestQueue.reschedule(
      { ...claim, payload: { artifactId, command: { projectId } } },
      GitHubProviderResultStatus.ProviderUnavailable
    );
    expect(mocks.db.gitHubIssueMirror.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ artifactId }),
      })
    );
    expect(mocks.db.gitHubProjectMirror.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ projectId }) })
    );
  });
  it("leaves mirror state alone for a field conflict", async () => {
    await githubSyncRequestQueue.reschedule(
      { ...claim, payload: { artifactId, projectId } },
      GitHubSyncRequestReason.FieldConflict
    );
    expect(mocks.db.gitHubIssueMirror.updateMany).not.toHaveBeenCalled();
    expect(mocks.db.gitHubProjectMirror.updateMany).not.toHaveBeenCalled();
  });
  it("never notifies about a failed failure notification", async () => {
    await githubSyncRequestQueue.reschedule(
      { ...claim, attempts: 5, kind: GitHubSyncWorkKind.NotifyFailure },
      GitHubSyncRequestReason.AdminNotificationUnavailable,
      60
    );
    expect(mocks.db.gitHubSyncRequest.upsert).not.toHaveBeenCalled();
  });
});

describe("latest intent serialization", () => {
  it("retains the active lease when a newer desired value replaces the queued intent", async () => {
    await githubSyncRequestQueue.enqueueLatest(organizationId, {
      operationKey: "field:1",
      subjectKey: "project:1",
      kind: GitHubSyncWorkKind.PublishProject,
      actorId: "actor",
      payload: { value: "new" },
    });
    const call = mocks.db.gitHubSyncRequest.upsert.mock.calls[0][0];
    expect(call.update).toMatchObject({
      payload: { value: "new" },
      claimGeneration: { increment: 1 },
    });
    expect(call.update).not.toHaveProperty("claimedAt");
  });
  it("releases a superseded writer's own lease while retaining the new generation", async () => {
    await githubSyncRequestQueue.release(claim);
    expect(mocks.db.gitHubSyncRequest.updateMany).toHaveBeenCalledWith({
      where: { id: claim.id, organizationId, claimedAt: claim.claimedAt },
      data: { claimedAt: null },
    });
  });
  it("does not refresh a write after disabling integration", async () => {
    mocks.db.gitHubIssueSyncConfig.findUnique.mockResolvedValue({
      enabled: false,
    });
    expect(await githubSyncRequestQueue.refreshBeforeWrite({ ...claim })).toBe(
      false
    );
    expect(mocks.db.gitHubSyncRequest.updateMany).not.toHaveBeenCalled();
  });
  it("checks both generation and lease when renewing before a provider write", async () => {
    const copy = { ...claim };
    const now = new Date(claim.claimedAt.getTime() + 1000);
    expect(await githubSyncRequestQueue.refreshBeforeWrite(copy, now)).toBe(
      true
    );
    expect(mocks.db.gitHubSyncRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: claim.id,
          organizationId,
          claimGeneration: claim.claimGeneration,
          claimedAt: claim.claimedAt,
          AND: { claimedAt: { gt: new Date(now.getTime() - 120_000) } },
        }),
        data: { claimedAt: now },
      })
    );
    expect(copy.claimedAt).toEqual(now);
  });
  it("does not authorize the old provider write after a successor supersedes it", async () => {
    mocks.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 0 });
    expect(await githubSyncRequestQueue.refreshBeforeWrite({ ...claim })).toBe(
      false
    );
  });
});

it("claims fresh live work before 100 older historical issue snapshots", async () => {
  const old = new Date("2026-12-01T00:00:00Z");
  const now = new Date("2026-12-04T00:00:00Z");
  const rows: GitHubSyncRequest[] = [
    ...Array.from({ length: 100 }, (_, i) => ({
      ...claim,
      id: `history-${i}`,
      kind: GitHubSyncWorkKind.IssueSnapshot,
      operationKey: `history-${i}`,
      subjectKey: `history-${i}`,
      nextAttemptAt: old,
      claimedAt: null,
    })),
    {
      ...claim,
      id: "live",
      kind: GitHubSyncWorkKind.CommentEvent,
      subjectKey: "live",
      nextAttemptAt: now,
      claimedAt: null,
    },
  ];
  mocks.db.gitHubSyncRequest.findMany.mockImplementation(({ where, take }) =>
    rows
      .filter((row) =>
        where.kind.in
          ? where.kind.in.includes(row.kind)
          : !where.kind.notIn.includes(row.kind)
      )
      .sort((a, b) => a.nextAttemptAt.getTime() - b.nextAttemptAt.getTime())
      .slice(0, take)
  );
  mocks.db.gitHubSyncRequest.findFirst.mockImplementation(({ where }) =>
    where.id ? rows.find((row) => row.id === where.id) : null
  );
  mocks.db.gitHubSyncRequest.updateMany.mockImplementation(
    ({ where, data }) => {
      const row = rows.find((row) => row.id === where.id);
      if (!row) {
        return { count: 0 };
      }
      row.claimedAt = data.claimedAt;
      row.claimGeneration += 1;
      return { count: 1 };
    }
  );
  expect((await githubSyncRequestQueue.claim(organizationId, now))?.id).toBe(
    "live"
  );
});
it("enqueues no batch rows or transaction for an empty latest-intent set", async () => {
  await githubSyncRequestQueue.enqueueLatestMany(organizationId, []);
  expect(mocks.db.$executeRaw).not.toHaveBeenCalled();
});
it("deduplicates latest native intents and preserves the active lease in setwise UPSERT", async () => {
  await githubSyncRequestQueue.enqueueLatestMany(organizationId, [
    {
      operationKey: "same",
      subjectKey: "issue",
      kind: GitHubSyncWorkKind.PublishProject,
      actorId: organizationId,
      payload: { value: 1 },
    },
    {
      operationKey: "same",
      subjectKey: "issue",
      kind: GitHubSyncWorkKind.PublishProject,
      actorId: organizationId,
      payload: { value: 2 },
    },
  ]);
  expect(mocks.db.$executeRaw).toHaveBeenCalledTimes(1);
  const sql = mocks.db.$executeRaw.mock.calls[0][0];
  expect(sql.sql).toContain("ON CONFLICT (organization_id,operation_key)");
  expect(sql.sql).toContain(
    "claim_generation=github_sync_requests.claim_generation+1"
  );
  expect(sql.sql).not.toContain("claimed_at=");
  expect(sql.values).toContain('{"value":2}');
  expect(sql.values).not.toContain('{"value":1}');
});
