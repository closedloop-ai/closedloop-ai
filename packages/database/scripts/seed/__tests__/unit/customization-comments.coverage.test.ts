import { describe, expect, it, vi } from "vitest";
import { ThreadSource, ThreadStatus } from "../../../../generated/client";
import type { CoreSeedResult } from "../../core";
import { seedComments } from "../../customization-comments";
import { deterministicUuid } from "../../helpers";
import {
  getSeedTargetRanges,
  SeedAuditMode,
  SeedProfileName,
  SeedRngMode,
  type SeedRunPlan,
  SeedTransactionMode,
} from "../../profiles";
import { BASELINE_ORG_ID, baselineContext } from "../fixtures/baseline-org";
import { createMockPrisma } from "../fixtures/mock-prisma";

function buildCoreSeedResult(): CoreSeedResult {
  const artifactIds = Array.from({ length: 5 }, (_, i) =>
    deterministicUuid(`comments-fixture:artifact:${i}`)
  );
  return {
    teamId: deterministicUuid("comments-fixture:team"),
    projectIds: [deterministicUuid("comments-fixture:project:0")],
    artifactIds,
    githubInstallationId: deterministicUuid(
      "comments-fixture:github-installation"
    ),
    githubRepositoryId: deterministicUuid("comments-fixture:github-repo"),
    branchArtifactId: deterministicUuid("comments-fixture:branch-artifact"),
  };
}

function buildFixedPlan(commentsTarget: number): SeedRunPlan {
  const targets = {
    projects: 1,
    artifacts: 10,
    comments: commentsTarget,
  };
  return {
    profile: SeedProfileName.Minimal,
    targets,
    targetRanges: getSeedTargetRanges(targets),
    multiplier: 1,
    rngMode: SeedRngMode.Fixed,
    rngSeed: "fixed-comments-test",
    clock: { baseDate: new Date("2026-01-01T12:00:00.000Z") },
    auditMode: SeedAuditMode.CleanOrg,
    orgPreflight: { conflicts: [] },
    transaction: {
      mode: SeedTransactionMode.SingleTransaction,
      timeoutMs: 30_000,
      maxWaitMs: 5000,
      batchSize: 1000,
    },
    allowSharedStage: false,
    target: { source: "legacy-default" },
    reset: { requested: false, force: false },
  };
}

function buildPerfPlan(
  commentsTarget: number,
  rngSeed = "perf-comments-test"
): SeedRunPlan {
  const targets = {
    projects: 1,
    artifacts: 10,
    comments: commentsTarget,
  };
  return {
    profile: SeedProfileName.Perf,
    targets,
    targetRanges: getSeedTargetRanges(targets),
    multiplier: 1,
    rngMode: SeedRngMode.Perf,
    rngSeed,
    clock: { baseDate: new Date("2026-01-01T12:00:00.000Z") },
    auditMode: SeedAuditMode.CleanOrg,
    orgPreflight: { conflicts: [] },
    transaction: {
      mode: SeedTransactionMode.SingleTransaction,
      timeoutMs: 30_000,
      maxWaitMs: 5000,
      batchSize: 1000,
    },
    allowSharedStage: false,
    target: { source: "legacy-default" },
    reset: { requested: false, force: false },
  };
}

function buildReadyMock() {
  const prisma = createMockPrisma();
  const p = vi.mocked(prisma, true);
  vi.mocked(prisma.commentThread.upsert, { partial: true }).mockImplementation(
    (args) => Promise.resolve({ id: args.create.id as string })
  );
  vi.mocked(prisma.comment.upsert, { partial: true }).mockImplementation(
    (args) => Promise.resolve({ id: args.create.id as string })
  );
  vi.mocked(prisma.commentReaction.upsert, {
    partial: true,
  }).mockImplementation((args) =>
    Promise.resolve({ id: args.create.id as string })
  );
  vi.mocked(prisma.commentAttachment.upsert, {
    partial: true,
  }).mockImplementation((args) =>
    Promise.resolve({ id: args.create.id as string })
  );
  return { prisma, p };
}

describe("seedComments — fixed-RNG scaled threads (one comment per thread)", () => {
  it("cycles through every ThreadSource and reflects it in the scaled thread state", async () => {
    const { prisma, p } = buildReadyMock();
    const coreResult = buildCoreSeedResult();
    const plan = buildFixedPlan(8);

    await seedComments(prisma, baselineContext, coreResult, plan);

    const scaledThreadCreates = p.commentThread.upsert.mock.calls
      .map((call) => call[0].create)
      .filter((create) => (create.id ?? "").length > 0)
      .slice(-3);

    expect(scaledThreadCreates.map((c) => c.source)).toEqual([
      ThreadSource.NATIVE,
      ThreadSource.LIVEBLOCKS,
      ThreadSource.GITHUB,
    ]);

    const [nativeCreate, liveblocksCreate, githubCreate] = scaledThreadCreates;
    expect(nativeCreate.status).toBe(ThreadStatus.OPEN);
    expect(nativeCreate.resolvedById).toBeNull();
    expect(nativeCreate.resolvedAt).toBeNull();
    expect(nativeCreate.roomId).toBeNull();

    expect(liveblocksCreate.status).toBe(ThreadStatus.OPEN);
    expect(liveblocksCreate.resolvedById).toBeNull();
    expect(liveblocksCreate.roomId).toContain(
      `seed-room-${BASELINE_ORG_ID.slice(0, 8)}-scaled-`
    );

    expect(githubCreate.status).toBe(ThreadStatus.RESOLVED);
    expect(githubCreate.resolvedById).toBe(baselineContext.userId);
    expect(githubCreate.resolvedAt).toEqual(plan.clock.baseDate);
    expect(githubCreate.roomId).toBeNull();
  });

  it("picks the scaled thread's artifact by cycling comment index, not RNG, in fixed mode", async () => {
    const { prisma, p } = buildReadyMock();
    const coreResult = buildCoreSeedResult();
    const plan = buildFixedPlan(6);

    await seedComments(prisma, baselineContext, coreResult, plan);

    const scaledThreadCreate =
      p.commentThread.upsert.mock.calls.at(-1)?.[0].create;

    expect(scaledThreadCreate?.artifactId).toBe(coreResult.artifactIds[1]);
  });
});

describe("seedComments — perf-RNG scaled threads (long-tail comment counts)", () => {
  it("skips a zero-sized thread and gives a multi-comment thread chained parentCommentIds", async () => {
    const { prisma, p } = buildReadyMock();
    const coreResult = buildCoreSeedResult();
    const plan = buildPerfPlan(8);

    await seedComments(prisma, baselineContext, coreResult, plan);

    expect(p.commentThread.upsert).toHaveBeenCalledTimes(4);

    const scaledCommentCreates = p.comment.upsert.mock.calls
      .map((call) => call[0].create)
      .filter((create) =>
        String(create.plainText).startsWith("Scaled seed comment")
      );
    expect(scaledCommentCreates).toHaveLength(3);

    const parentIds = scaledCommentCreates.map((c) => c.parentCommentId);
    expect(parentIds[0]).toBeNull();
    expect(parentIds[1]).not.toBeNull();
    expect(parentIds[2]).not.toBeNull();
    expect(parentIds[1]).not.toBe(parentIds[2]);
  });

  it("uses the seeded RNG (not the comment-index cycle) to pick source and artifact", async () => {
    const { prisma, p } = buildReadyMock();
    const coreResult = buildCoreSeedResult();
    const plan = buildPerfPlan(8, "perf-comments-a");

    await seedComments(prisma, baselineContext, coreResult, plan);

    const scaledThreadCreate =
      p.commentThread.upsert.mock.calls.at(-1)?.[0].create;

    expect(scaledThreadCreate?.source).toBe(ThreadSource.GITHUB);
    expect(scaledThreadCreate?.artifactId).toBe(coreResult.artifactIds[4]);
  });
});
