import {
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  BRANCH_PUSH_METHOD_VALUES,
  type SyncedArtifactRef,
} from "@repo/api/src/types/session-artifact-link";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type BranchLinksTxDouble,
  branchAuthorityMap,
  makeBranchLinksTx,
} from "@/__tests__/support/agent-sessions/branch-links.test-harness";
import { SessionIngestWorkBudget } from "../ingest-work-budget";
import { persistSessionBranchArtifactLinks } from "./branch-links";

const [GIT_PUSH_METHOD] = BRANCH_PUSH_METHOD_VALUES;
const OBSERVED_AT = "2026-05-20T17:03:00.000Z";
const ORG = "org-1";
const SESSION_ARTIFACT_ID = "persisted-session-1";
const REPO = "acme/web";
const BUDGET = SessionIngestWorkBudget.BranchMaterializationsPerSession;

const OVERFLOW = 37;

function pushedRef(index: number): SyncedArtifactRef {
  return {
    kind: ArtifactRefTargetKind.Branch,
    repositoryFullName: REPO,
    branchName: `feat/branch-${index}`,
    method: GIT_PUSH_METHOD,
    relation: ArtifactRefRelation.Created,
    observedAt: OBSERVED_AT,
  };
}

function pushedRefs(count: number): SyncedArtifactRef[] {
  return Array.from({ length: count }, (_, index) => pushedRef(index));
}

function run(
  double: BranchLinksTxDouble,
  artifactRefs: SyncedArtifactRef[]
): Promise<void> {
  return persistSessionBranchArtifactLinks(
    double.tx,
    ORG,
    SESSION_ARTIFACT_ID,
    artifactRefs,
    branchAuthorityMap([REPO])
  );
}

function enqueuedBranchNames(double: BranchLinksTxDouble): string[] {
  const names = new Set<string>();
  for (const call of double.queryRaw.mock.calls) {
    const statement = call[0] as
      | { sql?: string; values?: unknown[] }
      | undefined;
    if (!statement?.sql?.includes("INSERT INTO")) {
      continue;
    }
    for (const value of statement?.values ?? []) {
      if (typeof value === "string" && value.startsWith("feat/branch-")) {
        names.add(value);
      }
    }
  }
  return [...names];
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ISS-8186 branch materialization budget", () => {
  it("materializes exactly the budget and no more, however many identities arrive", async () => {
    const double = makeBranchLinksTx();

    await run(double, pushedRefs(BUDGET + OVERFLOW));

    expect(double.branchDetailFindMany).toHaveBeenCalledTimes(1);
    expect(double.branchDetailFindMany.mock.calls[0][0].where.OR).toHaveLength(
      BUDGET
    );
    expect(double.artifactCreateMany).toHaveBeenCalledTimes(1);
    expect(double.branchCreateMany).toHaveBeenCalledTimes(1);
    expect(double.artifactCreateMany.mock.calls[0][0].data).toHaveLength(
      BUDGET
    );
    expect(double.branchCreateMany.mock.calls[0][0].data).toHaveLength(BUDGET);
    expect(double.linkRow).toHaveBeenCalledTimes(BUDGET);
  });

  it("defers every identity past the budget to the durable retry store", async () => {
    const double = makeBranchLinksTx();

    await run(double, pushedRefs(BUDGET + OVERFLOW));

    const enqueued = enqueuedBranchNames(double);
    expect(enqueued).toHaveLength(OVERFLOW);
    expect(new Set(enqueued)).toEqual(
      new Set(
        Array.from(
          { length: OVERFLOW },
          (_, index) => `feat/branch-${BUDGET + index}`
        )
      )
    );
  });

  it("splits on the payload's own ref order, so a retry defers the same tail", async () => {
    const first = makeBranchLinksTx();
    const second = makeBranchLinksTx();
    const refs = pushedRefs(BUDGET + OVERFLOW);

    await run(first, refs);
    await run(second, refs);

    expect(enqueuedBranchNames(second)).toEqual(enqueuedBranchNames(first));
  });

  it("leaves an in-budget session materializing every identity inline", async () => {
    const double = makeBranchLinksTx();

    await run(double, pushedRefs(BUDGET));

    expect(double.artifactCreateMany).toHaveBeenCalledTimes(1);
    expect(double.artifactCreateMany.mock.calls[0][0].data).toHaveLength(
      BUDGET
    );
    expect(enqueuedBranchNames(double)).toEqual([]);
  });
});
