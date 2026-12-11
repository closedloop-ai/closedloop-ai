import {
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { Prisma } from "@repo/database";
import { describe, expect, it, vi } from "vitest";
import { createDbFanoutLimiter } from "./db-fanout";

let pageRows: unknown[] = [];

vi.mock("./agent-session-attribution-read", () => ({
  readSessionAttributionRecords: vi.fn(() => Promise.resolve(pageRows)),
}));

const { aggregateSessionAttributionLenses } = await import(
  "./agent-session-attribution"
);
const { readSessionAttributionRecords } = await import(
  "./agent-session-attribution-read"
);

const ANY_POPULATION = {
  fromSql: Prisma.sql`session_detail sd`,
  whereSql: Prisma.sql`cohort_marker(sd.artifact_id)`,
};

describe("aggregateSessionAttributionLenses — scan scoping (ISS-4549)", () => {
  it("reads the attribution population for the caller's own sessions", async () => {
    pageRows = [];
    const population = {
      fromSql: Prisma.sql`session_detail sd`,
      whereSql: Prisma.sql`cohort_marker(sd.artifact_id, ${"user-1"})`,
    };
    vi.mocked(readSessionAttributionRecords).mockClear();

    await aggregateSessionAttributionLenses("org-1", population);

    expect(
      vi.mocked(readSessionAttributionRecords).mock.calls[0]?.slice(0, 2)
    ).toEqual(["org-1", population]);
  });

  it("hands the caller's shared limiter to the read (ISS-7598)", async () => {
    pageRows = [];
    const population = {
      fromSql: Prisma.sql`session_detail sd`,
      whereSql: Prisma.sql`cohort_marker(sd.artifact_id, ${"user-3"})`,
    };
    const limiter = createDbFanoutLimiter();
    vi.mocked(readSessionAttributionRecords).mockClear();

    await aggregateSessionAttributionLenses("org-1", population, limiter);

    expect(vi.mocked(readSessionAttributionRecords)).toHaveBeenCalledWith(
      "org-1",
      population,
      limiter
    );
  });

  it("returns empty lenses when the read yields no session→PR links", async () => {
    pageRows = [];

    const lenses = await aggregateSessionAttributionLenses(
      "org-1",
      ANY_POPULATION
    );

    expect(lenses).toEqual({ byBranch: [], byPr: [] });
  });

  it("splits one reused-branch share across only its declared PR identities", async () => {
    const detail = (number: number, isCurrent: boolean) => ({
      number,
      title: `PR ${number}`,
      isCurrent,
      lastVerifiedAt: new Date("2026-08-17T12:00:00.000Z"),
      repositoryFullName: "acme/web",
      repository: { fullName: "acme/web" },
    });
    pageRows = [
      {
        artifactId: "session-1",
        inputTokens: 100n,
        outputTokens: 50n,
        cacheReadTokens: 20n,
        cacheWriteTokens: 10n,
        estimatedCost: 12,
        artifact: {
          organizationId: "org-1",
          sourceLinks: [
            {
              metadata: {
                linkKind: SessionArtifactLinkKind.SessionBranch,
                linkKinds: [SessionArtifactLinkKind.SessionPrSet],
                confidence: 1,
                prRefs: [1, 2].map((prNumber) => ({
                  repositoryFullName: "acme/web",
                  prNumber,
                  relationTypes: [SessionPrRelationType.Created],
                })),
              },
              targetId: "branch-1",
              target: {
                organizationId: "org-1",
                branch: {
                  branchName: "feat/reused",
                  repository: { fullName: "acme/web" },
                  currentPullRequestDetail: detail(3, true),
                },
                pullRequestDetails: [
                  detail(1, false),
                  detail(2, false),
                  detail(3, true),
                ],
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
    expect(lenses.byBranch[0]?.estimatedCost).toBe(12);
    expect(lenses.byPr.map((pr) => pr.prNumber).sort()).toEqual([1, 2]);
    expect(lenses.byPr.map((pr) => pr.estimatedCost)).toEqual([6, 6]);
  });

  it("allows unique-Branch inference only for valid legacy metadata", async () => {
    pageRows = [
      attributionRow({ linkKind: SessionArtifactLinkKind.SessionPr }),
    ];

    const lenses = await aggregateSessionAttributionLenses(
      "org-1",
      ANY_POPULATION
    );

    expect(lenses.byPr.map((pr) => pr.prNumber)).toEqual([7]);
  });

  it.each([
    [
      "canonical empty",
      { linkKind: SessionArtifactLinkKind.SessionPr, prRefs: [] },
    ],
    [
      "stale scalar plus canonical empty",
      {
        linkKind: SessionArtifactLinkKind.SessionPr,
        repositoryFullName: "stale/repo",
        prNumber: 99,
        prRefs: [],
      },
    ],
    [
      "malformed",
      { linkKind: SessionArtifactLinkKind.SessionPr, prRefs: "bad" },
    ],
    [
      "set marker without array",
      {
        linkKind: SessionArtifactLinkKind.SessionBranch,
        linkKinds: [SessionArtifactLinkKind.SessionPrSet],
      },
    ],
  ])("fails closed for %s metadata", async (_label, metadata) => {
    pageRows = [attributionRow(metadata)];

    const lenses = await aggregateSessionAttributionLenses(
      "org-1",
      ANY_POPULATION
    );

    expect(lenses.byPr).toEqual([]);
  });

  it("attributes every PR on a link with more refs than the retired read bound (ISS-8064)", async () => {
    const prRefs = Array.from({ length: 501 }, (_, index) => ({
      repositoryFullName: "acme/web",
      prNumber: index + 1,
      relationTypes: [],
    }));
    pageRows = [
      attributionRow({
        linkKind: SessionArtifactLinkKind.SessionPr,
        prRefs,
      }),
    ];

    const lenses = await aggregateSessionAttributionLenses(
      "org-1",
      ANY_POPULATION
    );

    expect(lenses.byPr.map((pr) => pr.prNumber)).toEqual([7]);
  });
});

function attributionRow(metadata: Record<string, unknown>) {
  const detail = {
    number: 7,
    title: "PR 7",
    isCurrent: true,
    lastVerifiedAt: new Date("2026-08-17T12:00:00.000Z"),
    repositoryFullName: "acme/web",
    repository: { fullName: "acme/web" },
  };
  return {
    artifactId: "session-fallback",
    inputTokens: 10n,
    outputTokens: 5n,
    cacheReadTokens: 2n,
    cacheWriteTokens: 1n,
    estimatedCost: 1,
    artifact: {
      organizationId: "org-1",
      sourceLinks: [
        {
          metadata,
          targetId: "branch-fallback",
          target: {
            organizationId: "org-1",
            branch: {
              branchName: "feat/fallback",
              repository: { fullName: "acme/web" },
              currentPullRequestDetail: detail,
            },
            pullRequestDetails: [detail],
          },
        },
      ],
    },
  };
}
