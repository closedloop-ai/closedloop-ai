import {
  ArtifactRefRelation,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { describe, expect, it, vi } from "vitest";
import { prLinkUpserts } from "@/__tests__/support/agent-sessions/pr-link-writes.test-helpers";
import { POSTGRES_MAX_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";
import type { BranchRefAggregate } from "./branch-ref-aggregate";
import { persistSessionPrArtifactLinks } from "./pr-links";
import { sessionPullRequestDetailKey } from "./pull-request-details";

const ORG = "org-1";
const SESSION_ARTIFACT_ID = "session-1";
const REPO = "acme/web";
const PAST_EVERY_BIND_CEILING = POSTGRES_MAX_BIND_PARAMETERS;
const MOST_BINDS_IN_ONE_STATEMENT = 12;
const PAST_EVERY_BIND_CEILING_TIMEOUT_MS = 10_000;

describe("persistSessionPrArtifactLinks statement count", () => {
  it(
    "issues the same statements for 2 PR-head branches as for past the bind ceiling",
    async () => {
      const small = await persistBranches(2);
      const large = await persistBranches(PAST_EVERY_BIND_CEILING);

      expect(small.upsertCalls).toBe(0);
      expect(large.upsertCalls).toBe(0);
      expect(large.statementCount).toBe(small.statementCount);
      expect(prLinkUpserts(small.executeRaw)).toHaveLength(2);
      expect(prLinkUpserts(large.executeRaw)).toHaveLength(
        PAST_EVERY_BIND_CEILING
      );
    },
    PAST_EVERY_BIND_CEILING_TIMEOUT_MS
  );

  it(
    "binds no per-branch list: no in/notIn filter, and a fixed few binds per statement",
    async () => {
      const large = await persistBranches(PAST_EVERY_BIND_CEILING);

      expect(large.bindListFilters).toBe(0);
      expect(large.mostBindsInOneStatement).toBeLessThanOrEqual(
        MOST_BINDS_IN_ONE_STATEMENT
      );
    },
    PAST_EVERY_BIND_CEILING_TIMEOUT_MS
  );

  it("deletes every stale link in one statement and reads existing state in one query", async () => {
    const stale = await persistBranches(2, { staleLinks: 40_000 });

    const deletes = stale.executeRaw.mock.calls.filter(
      ([strings]) =>
        Array.isArray(strings) &&
        strings.join("").includes("DELETE FROM artifact_links")
    );
    expect(deletes).toHaveLength(1);
    expect(deletes[0]?.[2]).toHaveLength(40_000);
    const existingReads = stale.queryRaw.mock.calls.filter(
      ([strings]) =>
        Array.isArray(strings) &&
        strings.join("").includes("FROM artifact_links")
    );
    expect(existingReads).toHaveLength(1);
  });
});

async function persistBranches(
  branchCount: number,
  options: { staleLinks?: number } = {}
) {
  const executeRaw = vi.fn().mockResolvedValue(1);
  const queryRaw = vi.fn().mockResolvedValue([]);
  const upsert = vi.fn().mockResolvedValue({ id: "link-1" });
  const findMany = vi.fn().mockImplementation((args: SelectArgs) => {
    const isRetractionLookup = !args.select?.metadata && args.select?.id;
    return Promise.resolve(
      isRetractionLookup
        ? Array.from({ length: options.staleLinks ?? 0 }, (_, i) => ({
            id: `stale-link-${i}`,
            targetId: `stale-branch-${i}`,
          }))
        : []
    );
  });
  const deleteMany = vi.fn().mockResolvedValue({ count: 0 });
  const tx = {
    $executeRaw: executeRaw,
    $queryRaw: queryRaw,
    artifactLink: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      deleteMany,
      findMany,
      update: vi.fn().mockResolvedValue({ id: "link-1" }),
      upsert,
    },
    sessionDetail: {
      findUnique: vi.fn().mockResolvedValue({ metadata: null }),
      update: vi.fn().mockResolvedValue({ artifactId: SESSION_ARTIFACT_ID }),
    },
  } as unknown as Parameters<typeof persistSessionPrArtifactLinks>[0];
  const prNumbers = Array.from({ length: branchCount }, (_, i) => i + 1);

  await persistSessionPrArtifactLinks(
    tx,
    ORG,
    SESSION_ARTIFACT_ID,
    prNumbers.map((prNumber) => ({
      repositoryFullName: REPO,
      prNumber,
      relationType: SessionPrRelationType.Created,
    })),
    new Map(
      prNumbers.map((prNumber) => [
        sessionPullRequestDetailKey(REPO, prNumber),
        {
          prDetailId: `prd-${prNumber}`,
          branchArtifactId: `branch-${prNumber}`,
          branchAssociation: prHeadAggregate(prNumber),
        },
      ])
    ),
    undefined,
    true
  );

  const rawCalls = [...executeRaw.mock.calls, ...queryRaw.mock.calls];
  const prismaCalls = [
    ...findMany.mock.calls,
    ...deleteMany.mock.calls,
    ...upsert.mock.calls,
  ];
  return {
    executeRaw,
    queryRaw,
    upsertCalls: upsert.mock.calls.length,
    statementCount: rawCalls.length + prismaCalls.length,
    mostBindsInOneStatement: Math.max(...rawCalls.map(bindCount)),
    bindListFilters: prismaCalls.reduce(
      (total, call) => total + countBindListFilters(call),
      0
    ),
  };
}

function bindCount(call: unknown[]): number {
  const [first] = call;
  return first && typeof first === "object" && "values" in first
    ? (first as { values: unknown[] }).values.length
    : call.length - 1;
}

type SelectArgs = { select?: { id?: boolean; metadata?: boolean } };

function countBindListFilters(value: unknown): number {
  if (Array.isArray(value)) {
    return value.reduce((total, item) => total + countBindListFilters(item), 0);
  }
  if (!value || typeof value !== "object") {
    return 0;
  }
  return Object.entries(value).reduce(
    (total, [key, child]) =>
      total +
      ((key === "in" || key === "notIn") && Array.isArray(child) ? 1 : 0) +
      countBindListFilters(child),
    0
  );
}

function prHeadAggregate(prNumber: number): BranchRefAggregate {
  return {
    repositoryFullName: REPO,
    branchName: `feat/branch-${prNumber}`,
    method: "pr_head_ref",
    relation: ArtifactRefRelation.Created,
    branchLifecycleEvents: [],
    pullRequestObserved: true,
    branchRefObserved: false,
    prRefs: [
      {
        repositoryFullName: REPO,
        prNumber,
        relationTypes: [SessionPrRelationType.Created],
      },
    ],
  };
}
