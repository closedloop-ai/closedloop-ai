import {
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { describe, expect, it, vi } from "vitest";

let pageRows: unknown[] = [];
const tokenUsageRows = vi.hoisted(() => ({ rows: [] as unknown[] }));

vi.mock("./agent-session-attribution-read", () => ({
  readSessionAttributionRecords: vi.fn(() => Promise.resolve(pageRows)),
}));

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/database")>();
  return {
    Prisma: actual.Prisma,
    withDb: vi.fn((callback: (db: unknown) => unknown) =>
      callback({
        agentSessionTokenUsage: {
          findMany: vi.fn(() => Promise.resolve(tokenUsageRows.rows)),
        },
      })
    ),
  };
});

const { Prisma } = await import("@repo/database");
const {
  aggregateSessionAttributionLenses,
  aggregateArtifactUsageByTargetShare,
} = await import("./agent-session-attribution");
const { readSessionAttributionRecords } = await import(
  "./agent-session-attribution-read"
);

const ANY_POPULATION = {
  fromSql: Prisma.sql`session_detail sd`,
  whereSql: Prisma.sql`cohort_marker(sd.artifact_id)`,
};

const ORG_ID = "org-1";
const REPO = "acme/web";
const VERIFIED_AT = new Date("2026-08-17T12:00:00.000Z");

function prDetail(prNumber: number, repositoryFullName = REPO) {
  return {
    number: prNumber,
    title: `PR ${prNumber}`,
    isCurrent: true,
    lastVerifiedAt: VERIFIED_AT,
    repositoryFullName,
    repository: { fullName: repositoryFullName },
  };
}

function prOnlySession(
  sessionId: string,
  prNumber: number,
  relationTypes: SessionPrRelationType[]
) {
  const detail = prDetail(prNumber);
  return {
    artifactId: sessionId,
    inputTokens: 1n,
    outputTokens: 1n,
    cacheReadTokens: 0n,
    cacheWriteTokens: 0n,
    estimatedCost: 0,
    artifact: {
      organizationId: ORG_ID,
      sourceLinks: [
        {
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionPr,
            prRefs: [{ repositoryFullName: REPO, prNumber, relationTypes }],
          },
          targetId: `branch-${sessionId}`,
          target: {
            organizationId: ORG_ID,
            branch: {
              branchName: `feat/${sessionId}`,
              repository: { fullName: REPO },
              currentPullRequestDetail: detail,
            },
            pullRequestDetails: [detail],
          },
        },
      ],
    },
  };
}

describe("dedupeSessionBranches org-scoping and branch-presence filters", () => {
  it("drops a cross-org source link and a branch-less source link, leaving no branches", async () => {
    pageRows = [
      {
        artifactId: "session-filtered",
        inputTokens: 1n,
        outputTokens: 1n,
        cacheReadTokens: 0n,
        cacheWriteTokens: 0n,
        estimatedCost: 0,
        artifact: {
          organizationId: ORG_ID,
          sourceLinks: [
            {
              metadata: { linkKind: SessionArtifactLinkKind.SessionPr },
              targetId: "branch-other-org",
              target: {
                organizationId: "org-other",
                branch: {
                  branchName: "feat/other-org",
                  repository: { fullName: REPO },
                  currentPullRequestDetail: null,
                },
                pullRequestDetails: [],
              },
            },
            {
              metadata: { linkKind: SessionArtifactLinkKind.SessionPr },
              targetId: "branch-missing",
              target: {
                organizationId: ORG_ID,
                branch: null,
                pullRequestDetails: [],
              },
            },
          ],
        },
      },
    ];

    const lenses = await aggregateSessionAttributionLenses(
      "org-1",
      ANY_POPULATION
    );

    expect(lenses).toEqual({ byBranch: [], byPr: [] });
  });
});

describe("dedupeSessionBranches merges two source links pointing at the same branch artifact", () => {
  it("merges PR refs by identity, keeps the stronger purpose on a collision, and falls back repositoryFullName to null with no repository", async () => {
    const detailOne = prDetail(1);
    const detailTwo = prDetail(2);
    pageRows = [
      {
        artifactId: "session-merge",
        inputTokens: 4n,
        outputTokens: 2n,
        cacheReadTokens: 0n,
        cacheWriteTokens: 0n,
        estimatedCost: 0,
        artifact: {
          organizationId: ORG_ID,
          sourceLinks: [
            {
              metadata: {
                linkKind: SessionArtifactLinkKind.SessionPr,
                prRefs: [
                  {
                    repositoryFullName: REPO,
                    prNumber: 1,
                    relationTypes: [SessionPrRelationType.Reviewed],
                  },
                ],
              },
              targetId: "branch-shared",
              target: {
                organizationId: ORG_ID,
                branch: {
                  branchName: "feat/shared",
                  repository: null,
                  currentPullRequestDetail: detailOne,
                },
                pullRequestDetails: [detailOne, detailTwo],
              },
            },
            {
              metadata: {
                linkKind: SessionArtifactLinkKind.SessionPr,
                prRefs: [
                  {
                    repositoryFullName: REPO,
                    prNumber: 1,
                    relationTypes: [SessionPrRelationType.Referenced],
                  },
                  {
                    repositoryFullName: REPO,
                    prNumber: 2,
                    relationTypes: [SessionPrRelationType.Referenced],
                  },
                ],
              },
              targetId: "branch-shared",
              target: {
                organizationId: ORG_ID,
                branch: {
                  branchName: "feat/shared",
                  repository: null,
                  currentPullRequestDetail: detailOne,
                },
                pullRequestDetails: [detailOne, detailTwo],
              },
            },
          ],
        },
      },
    ];

    const lenses = await aggregateSessionAttributionLenses(
      "org-1",
      ANY_POPULATION
    );

    expect(lenses.byBranch).toHaveLength(1);
    expect(lenses.byBranch[0]?.repositoryFullName).toBeNull();

    const byPrNumber = new Map(lenses.byPr.map((pr) => [pr.prNumber, pr]));
    expect(byPrNumber.get(1)?.purpose).toBe("reviewed");
    expect(byPrNumber.get(2)?.purpose).toBe("referenced");
  });
});

describe("uniqueLegacyPrRef field-resolution and identity-count branches", () => {
  it("skips a zero-numbered detail rather than attributing PR #0", async () => {
    pageRows = [
      legacySession("session-zero", {
        currentPullRequestDetail: {
          number: 0,
          repository: { fullName: REPO },
          repositoryFullName: null,
        },
        pullRequestDetails: [prDetail(8)],
      }),
    ];

    const lenses = await aggregateSessionAttributionLenses(
      "org-1",
      ANY_POPULATION
    );

    expect(lenses.byPr).toHaveLength(1);
    expect(lenses.byPr[0]?.prNumber).toBe(8);
    expect(lenses.byPr[0]?.repositoryFullName).toBe(REPO);
  });

  it("drops a detail whose repository name resolves from no source in the fallback chain", async () => {
    pageRows = [
      legacySession("session-unresolvable", {
        currentPullRequestDetail: {
          number: 9,
          repository: null,
          repositoryFullName: null,
        },
        pullRequestDetails: [prDetail(11)],
      }),
    ];

    const lenses = await aggregateSessionAttributionLenses(
      "org-1",
      ANY_POPULATION
    );

    expect(lenses.byPr).toHaveLength(1);
    expect(lenses.byPr[0]?.prNumber).toBe(11);
    expect(lenses.byPr[0]?.repositoryFullName).toBe(REPO);
  });

  it("walks the repositoryFullName fallback and fails closed on more than one surviving identity", async () => {
    const viaDetailRepositoryFullName = {
      number: 8,
      repository: null,
      repositoryFullName: "legacy/repo",
    };

    pageRows = [
      legacySession("session-legacy", {
        currentPullRequestDetail: null,
        pullRequestDetails: [viaDetailRepositoryFullName, prDetail(10)],
      }),
    ];

    const lenses = await aggregateSessionAttributionLenses(
      "org-1",
      ANY_POPULATION
    );

    expect(lenses.byPr).toEqual([]);
    expect(lenses.byBranch).toHaveLength(1);
  });
});

describe("chooseStrongerSessionPrPurpose precedence across repeated cross-session PR merges", () => {
  it("keeps the strongest purpose seen so far rather than the most recent one", async () => {
    pageRows = [
      prOnlySession("s1", 42, [SessionPrRelationType.Referenced]),
      prOnlySession("s2", 42, [SessionPrRelationType.Reviewed]),
      prOnlySession("s3", 42, [SessionPrRelationType.Referenced]),
      prOnlySession("t1", 43, []),
      prOnlySession("t2", 43, [SessionPrRelationType.Referenced]),
      prOnlySession("t3", 43, [SessionPrRelationType.Referenced]),
      prOnlySession("u1", 44, []),
      prOnlySession("u2", 44, []),
    ];

    const lenses = await aggregateSessionAttributionLenses(
      "org-1",
      ANY_POPULATION
    );

    const byPrNumber = new Map(lenses.byPr.map((pr) => [pr.prNumber, pr]));
    expect(byPrNumber.get(42)?.purpose).toBe("reviewed");
    expect(byPrNumber.get(43)?.purpose).toBe("referenced");
    expect(byPrNumber.get(44)?.purpose).toBe("unknown");
  });
});

describe("accumulateArtifactUsageSession excludes sessions with no matching target branch", () => {
  it("omits a session from totals and shares when none of its branches match the target artifact, and drops a token row with no matching session share", async () => {
    pageRows = [
      prOnlySession("session-match", 1, [SessionPrRelationType.Created]),
    ];
    tokenUsageRows.rows = [
      {
        agentSessionId: "session-match",
        model: "claude",
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCost: 1,
      },
      {
        agentSessionId: "session-unknown",
        model: "claude",
        inputTokens: 999,
        outputTokens: 999,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCost: 99,
      },
    ];

    const summary = await aggregateArtifactUsageByTargetShare({
      artifactId: "artifact-1",
      artifactSlug: "ART-1",
      organizationId: ORG_ID,
      sessionArtifactIds: ["session-match"],
      targetArtifactId: "branch-does-not-exist",
    });

    const population = vi
      .mocked(readSessionAttributionRecords)
      .mock.calls.at(-1)?.[1];
    expect(population?.fromSql.sql).toBe("session_detail sd");
    expect(population?.whereSql.sql).toBe("sd.artifact_id = ANY(?::uuid[])");
    expect(population?.whereSql.values).toEqual([["session-match"]]);

    expect(summary.sessionCount).toBe(0);
    expect(summary.byModel).toEqual([]);
  });
});

function legacySession(
  sessionId: string,
  details: {
    currentPullRequestDetail: unknown;
    pullRequestDetails: unknown[];
  }
) {
  return {
    artifactId: sessionId,
    inputTokens: 1n,
    outputTokens: 1n,
    cacheReadTokens: 0n,
    cacheWriteTokens: 0n,
    estimatedCost: 0,
    artifact: {
      organizationId: ORG_ID,
      sourceLinks: [
        {
          metadata: { linkKind: SessionArtifactLinkKind.SessionPr },
          targetId: `branch-${sessionId}`,
          target: {
            organizationId: ORG_ID,
            branch: {
              branchName: `feat/${sessionId}`,
              repository: null,
              currentPullRequestDetail: details.currentPullRequestDetail,
            },
            pullRequestDetails: details.pullRequestDetails,
          },
        },
      ],
    },
  };
}
