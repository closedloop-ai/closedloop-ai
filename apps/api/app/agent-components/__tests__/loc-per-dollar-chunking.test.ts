import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import {
  LOC_SOURCE_BRANCH_FALLBACK,
  LOC_SOURCE_GIT,
} from "@repo/api/src/utils/session-loc";
import { log } from "@repo/observability/log";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({ withDb: vi.fn() }));

vi.mock("@repo/observability/log", () => ({
  log: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { POSTGRES_MAX_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";
import {
  loadSessionLocCost,
  SESSION_LOC_ID_CHUNK_SIZE,
} from "../loc-per-dollar";

const ORG = "org-1";
const CHUNK_READ_FAILURE = "canceling statement due to statement timeout";

type FindManyArgs = {
  where: { artifactId: { in: string[] } };
  take?: number;
};

function makeFakeDb(options: { rejectAtCall?: number } = {}) {
  const peak = { inFlight: 0 };
  let inFlight = 0;
  let calls = 0;
  const findMany = vi.fn(async (args: FindManyArgs) => {
    calls += 1;
    const call = calls;
    inFlight += 1;
    peak.inFlight = Math.max(peak.inFlight, inFlight);
    await new Promise((resolve) => setImmediate(resolve));
    inFlight -= 1;
    if (call === options.rejectAtCall) {
      throw new Error(CHUNK_READ_FAILURE);
    }
    const ids = args.where.artifactId.in;
    const returned = args.take === undefined ? ids : ids.slice(0, args.take);
    return returned.map((artifactId) => ({
      artifactId,
      linesAdded: 10,
      linesRemoved: 5,
      estimatedCost: 2,
      locSource: LOC_SOURCE_GIT,
      repositoryFullName: "acme/repo",
    }));
  });
  return {
    db: {
      artifactLink: { findMany: vi.fn() },
      sessionDetail: { findMany },
    } as unknown as Parameters<typeof loadSessionLocCost>[0],
    findMany,
    peak,
  };
}

function callArgs(findMany: ReturnType<typeof makeFakeDb>["findMany"]) {
  return findMany.mock.calls.map(([args]) => args);
}

describe("loadSessionLocCost id chunking (ISS-5738)", () => {
  it("keeps the chunk size under the Postgres bind-parameter ceiling", () => {
    expect(SESSION_LOC_ID_CHUNK_SIZE).toBeLessThan(
      POSTGRES_MAX_BIND_PARAMETERS
    );
  });

  it("issues no query for an empty id list", async () => {
    const { db, findMany } = makeFakeDb();

    const result = await loadSessionLocCost(db, ORG, []);

    expect(result.size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("keeps every IN predicate within the chunk size for an over-chunk id list", async () => {
    const ids = Array.from(
      { length: SESSION_LOC_ID_CHUNK_SIZE * 2 + 1 },
      (_, i) => `s${i}`
    );
    const { db, findMany } = makeFakeDb();

    await loadSessionLocCost(db, ORG, ids);

    const args = callArgs(findMany);
    expect(args).toHaveLength(3);
    for (const arg of args) {
      expect(arg.where.artifactId.in.length).toBeLessThanOrEqual(
        SESSION_LOC_ID_CHUNK_SIZE
      );
      expect(arg.where).toMatchObject({
        artifact: { organizationId: ORG },
      });
    }
  });

  it("merges every chunk into one map, so the LOC/cost fold is not truncated", async () => {
    const ids = Array.from(
      { length: SESSION_LOC_ID_CHUNK_SIZE * 2 + 1 },
      (_, i) => `s${i}`
    );
    const { db } = makeFakeDb();

    const result = await loadSessionLocCost(db, ORG, ids);

    expect(result.size).toBe(ids.length);
    for (const id of [
      "s0",
      `s${SESSION_LOC_ID_CHUNK_SIZE - 1}`,
      `s${SESSION_LOC_ID_CHUNK_SIZE}`,
      `s${ids.length - 1}`,
    ]) {
      expect(result.get(id)).toEqual({
        loc: 15,
        cost: 2,
        costMeasured: true,
        locSource: LOC_SOURCE_GIT,
        repositoryFullName: "acme/repo",
        branch: null,
        tokens: null,
      });
    }
  });

  it("derives branch-fallback identity from SessionBranch links", async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        artifactId: "s1",
        linesAdded: 10,
        linesRemoved: 5,
        estimatedCost: 2,
        locSource: LOC_SOURCE_BRANCH_FALLBACK,
        repositoryFullName: "fallback/repo",
      },
    ]);
    const artifactLinkFindMany = vi.fn().mockResolvedValue([
      {
        sourceId: "s1",
        targetId: "b1",
        branchParticipation: BranchParticipationKind.Wrote,
        lastContributedAt: new Date("2026-07-01T00:00:00.000Z"),
        createdAt: new Date("2026-07-01T00:00:00.000Z"),
        metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
        target: {
          name: "fallback-name",
          branch: {
            branchName: "feat/linked",
            repositoryFullName: "acme/repo",
          },
        },
      },
    ]);
    const db = {
      artifactLink: { findMany: artifactLinkFindMany },
      sessionDetail: { findMany },
    } as unknown as Parameters<typeof loadSessionLocCost>[0];

    const result = await loadSessionLocCost(db, ORG, ["s1"]);

    expect(artifactLinkFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: ORG,
          sourceId: { in: ["s1"] },
        }),
      })
    );
    expect(result.get("s1")).toEqual({
      loc: 15,
      cost: 2,
      costMeasured: true,
      locSource: LOC_SOURCE_BRANCH_FALLBACK,
      repositoryFullName: "acme/repo",
      branch: "feat/linked",
      tokens: null,
    });
  });

  it("chooses the latest authored branch link for branch-fallback identity", async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        artifactId: "s1",
        linesAdded: 10,
        linesRemoved: 5,
        estimatedCost: 2,
        locSource: LOC_SOURCE_BRANCH_FALLBACK,
        repositoryFullName: "fallback/repo",
      },
    ]);
    const artifactLinkFindMany = vi.fn().mockResolvedValue([
      {
        sourceId: "s1",
        targetId: "b-old",
        branchParticipation: BranchParticipationKind.Wrote,
        lastContributedAt: new Date("2026-07-01T00:00:00.000Z"),
        createdAt: new Date("2026-07-01T00:00:00.000Z"),
        metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
        target: {
          name: "old-name",
          branch: {
            branchName: "aaa-lexical-first",
            repositoryFullName: "acme/old",
          },
        },
      },
      {
        sourceId: "s1",
        targetId: "b-new",
        branchParticipation: BranchParticipationKind.Wrote,
        lastContributedAt: new Date("2026-07-02T00:00:00.000Z"),
        createdAt: new Date("2026-07-02T00:00:00.000Z"),
        metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
        target: {
          name: "new-name",
          branch: {
            branchName: "zzz-latest-write",
            repositoryFullName: "acme/new",
          },
        },
      },
    ]);
    const db = {
      artifactLink: { findMany: artifactLinkFindMany },
      sessionDetail: { findMany },
    } as unknown as Parameters<typeof loadSessionLocCost>[0];

    const result = await loadSessionLocCost(db, ORG, ["s1"]);

    expect(result.get("s1")).toMatchObject({
      repositoryFullName: "acme/new",
      branch: "zzz-latest-write",
    });
  });

  it("stays bind-safe and complete for an id set past the bind ceiling", async () => {
    const ids = Array.from(
      { length: POSTGRES_MAX_BIND_PARAMETERS * 3 },
      (_, i) => `s${i}`
    );
    const { db, findMany, peak } = makeFakeDb();

    const result = await loadSessionLocCost(db, ORG, ids);

    const args = callArgs(findMany);
    const widest = Math.max(
      ...args.map((arg) => arg.where.artifactId.in.length)
    );
    expect(widest).toBeLessThan(POSTGRES_MAX_BIND_PARAMETERS);
    const queried = args.flatMap((arg) => arg.where.artifactId.in);
    expect(queried).toHaveLength(ids.length);
    expect(new Set(queried).size).toBe(ids.length);
    expect(result.size).toBe(ids.length);
    expect(peak.inFlight).toBe(1);
  });

  it("returns an empty map, never the partially filled one, when a chunk read fails", async () => {
    const ids = Array.from(
      { length: SESSION_LOC_ID_CHUNK_SIZE * 3 },
      (_, i) => `s${i}`
    );
    const { db, findMany } = makeFakeDb({ rejectAtCall: 2 });

    const result = await loadSessionLocCost(db, ORG, ids);

    expect(result.size).toBe(0);
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(vi.mocked(log.error)).toHaveBeenCalledWith(
      "agent_components_loc_cost_load_failed",
      expect.objectContaining({
        chunkCount: 3,
        chunksRead: 1,
        organizationId: ORG,
        sessionCount: ids.length,
      })
    );
  });

  it("still issues a single query for an id list within the chunk size", async () => {
    const ids = Array.from(
      { length: SESSION_LOC_ID_CHUNK_SIZE },
      (_, i) => `s${i}`
    );
    const { db, findMany } = makeFakeDb();

    const result = await loadSessionLocCost(db, ORG, ids);

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(result.size).toBe(SESSION_LOC_ID_CHUNK_SIZE);
  });
});
