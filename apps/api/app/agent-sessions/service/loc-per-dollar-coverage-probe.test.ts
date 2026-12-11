import { LinkType } from "@repo/api/src/types/artifact";
import { LocPerDollarCoverageState } from "@repo/api/src/types/loc-per-dollar-coverage";
import {
  ArtifactRefMethod,
  SessionArtifactLinkKind,
} from "@repo/api/src/types/session-artifact-link";
import { Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  boundIdArrayOf,
  composedSqlOf,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { mocks } from "@/__tests__/support/agent-sessions/service.test-mocks";
import {
  MergedPrBranchAdmissionKind,
  sessionLinkedPopulationArms,
} from "@/lib/session-pr-links";
import { LINK_BRANCH_QUERY_CHUNK_SIZE } from "@/lib/session-pr-links-chunking";
import type { SessionPopulation } from "@/lib/session-pr-links-sql";
import {
  foldLocPerDollarCoverage,
  type NumeratorBranchCohort,
  readLocPerDollarCoverageCounts,
  resolveNumeratorBranchCohort,
} from "./loc-per-dollar-coverage";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

const ORGANIZATION_ID = "org-probe";
const BRANCH_A = "branch-a";
const BRANCH_B = "branch-b";
const SESSION_ONE = "session-1";
const SESSION_TWO = "session-2";
const REPOSITORY = "acme/repo";
const PR_A = 7;
const PR_B = 8;
const PR_REUSED = 9;

const DELIVERY: SessionPopulation = {
  containsSql: (sessionId) =>
    Prisma.sql`delivery_sentinel_contains(${sessionId}, ${"claude"})`,
};
const DENOMINATOR: SessionPopulation = {
  containsSql: (sessionId) =>
    Prisma.sql`denominator_sentinel_contains(${sessionId}, ${"claude"}, ${new Date(0)})`,
};
const DELIVERY_TEST = composedSqlOf(
  DELIVERY.containsSql(Prisma.sql`sd.artifact_id`)
);
const DENOMINATOR_TEST = composedSqlOf(
  DENOMINATOR.containsSql(Prisma.sql`sd.artifact_id`)
);

type ProbeLink = { sourceId: string; targetId: string; metadata: unknown };

function prLink(
  sourceId: string,
  targetId: string,
  prNumber: number
): ProbeLink {
  return {
    sourceId,
    targetId,
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionPr,
      prRefs: [{ repositoryFullName: REPOSITORY, prNumber, relationTypes: [] }],
    },
  };
}

function admits(...prNumbers: number[]) {
  return {
    identities: new Set(
      prNumbers.map((prNumber) => `${REPOSITORY}#${prNumber}`)
    ),
    legacyUniqueFallback: false,
    tierTwoUniqueBranchFallback: false,
  };
}

const COHORT: NumeratorBranchCohort = new Map([
  [BRANCH_A, admits(PR_A)],
  [BRANCH_B, admits(PR_B)],
]);

type ComposedStatement = { sql: string; values: unknown[] };

type Captured = {
  linkWhere?: Record<string, unknown>;
  rowsStatement?: ComposedStatement;
  countStatement?: ComposedStatement;
  inLists: string[][];
};

function sessionIdsIn(statement: ComposedStatement | undefined): string[] {
  return boundIdArrayOf(statement);
}

const COUNT_SELECT = "count(*)::int AS count";

function linkTargetIdsIn(where: Record<string, unknown>): string[] {
  const direct = (where.targetId as { in?: string[] } | undefined)?.in;
  if (direct) {
    return direct;
  }
  const clauses = (where.OR ?? []) as { targetId?: { in?: string[] } }[];
  return [...new Set(clauses.flatMap((clause) => clause.targetId?.in ?? []))];
}

type ProbeSession = {
  dataRevision: number | null;
  pendingChunkRevision: number | null;
  covered: boolean;
};

function installProbeDb(args: {
  links?: ProbeLink[];
  rows?: { dataRevision: number | null; pendingChunkRevision: number | null }[];
  coveredCount?: number;
  sessions?: Map<string, ProbeSession>;
  rejectOn?: "links" | "rows" | "count";
  bindLimit?: number;
}): Captured {
  const captured: Captured = { inLists: [] };
  const boom = new Error("db exploded");
  const overLimit = (ids: string[]) =>
    args.bindLimit !== undefined && ids.length > args.bindLimit;
  mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback({
      artifactLink: {
        findMany: vi.fn((query: { where: Record<string, unknown> }) => {
          captured.linkWhere = query.where;
          const targetIds = linkTargetIdsIn(query.where);
          captured.inLists.push(targetIds);
          if (args.rejectOn === "links" || overLimit(targetIds)) {
            return Promise.reject(boom);
          }
          const links = args.links ?? [];
          return Promise.resolve(
            links.filter((link) => targetIds.includes(link.targetId))
          );
        }),
      },
      $queryRaw: vi.fn((sql: unknown) => {
        const statement = composedSqlOf(sql);
        if (!statement) {
          return Promise.reject(new Error("not a composed statement"));
        }
        const ids = sessionIdsIn(statement);
        captured.inLists.push(ids);
        const overBinds =
          args.bindLimit !== undefined &&
          statement.values.length > args.bindLimit;
        if (statement.sql.includes(COUNT_SELECT)) {
          captured.countStatement = statement;
          if (args.rejectOn === "count" || overBinds) {
            return Promise.reject(boom);
          }
          return Promise.resolve([{ count: coveredCountOf(args, ids) }]);
        }
        captured.rowsStatement = statement;
        if (args.rejectOn === "rows" || overBinds) {
          return Promise.reject(boom);
        }
        return Promise.resolve(revisionRowsOf(args, ids));
      }),
    })
  );
  return captured;
}

function revisionRowsOf(
  args: {
    rows?: {
      dataRevision: number | null;
      pendingChunkRevision: number | null;
    }[];
    sessions?: Map<string, ProbeSession>;
  },
  ids: string[]
) {
  if (!args.sessions) {
    return args.rows ?? [];
  }
  return ids.flatMap((id) => {
    const session = args.sessions?.get(id);
    return session
      ? [
          {
            dataRevision: session.dataRevision,
            pendingChunkRevision: session.pendingChunkRevision,
          },
        ]
      : [];
  });
}

function coveredCountOf(
  args: { coveredCount?: number; sessions?: Map<string, ProbeSession> },
  ids: string[]
): number {
  if (!args.sessions) {
    return args.coveredCount ?? 0;
  }
  return ids.filter((id) => args.sessions?.get(id)?.covered).length;
}

function runProbe(cohort: NumeratorBranchCohort = COHORT) {
  return readLocPerDollarCoverageCounts(
    ORGANIZATION_ID,
    cohort,
    DELIVERY,
    DENOMINATOR
  );
}

const BOTH_LINKS = [
  prLink(SESSION_ONE, BRANCH_A, PR_A),
  prLink(SESSION_TWO, BRANCH_B, PR_B),
];

describe("readLocPerDollarCoverageCounts — which sessions it measures", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolves the cohort from the merged-PR branches, org-scoped, on metric PR and branch evidence", async () => {
    const captured = installProbeDb({ links: BOTH_LINKS });

    await runProbe();

    expect(captured.linkWhere).toEqual({
      linkType: LinkType.RelatesTo,
      OR: sessionLinkedPopulationArms(),
      organizationId: ORGANIZATION_ID,
      targetId: { in: [BRANCH_A, BRANCH_B] },
    });
  });

  it("scopes the population read by the DELIVERY population and the resolved cohort", async () => {
    const captured = installProbeDb({ links: BOTH_LINKS });

    await runProbe();

    expect(captured.rowsStatement?.sql).toContain(
      "sd.artifact_id = ANY(?::uuid[])"
    );
    expect(captured.rowsStatement?.sql).toContain(
      "sd.organization_id = ?::uuid"
    );
    expect(captured.rowsStatement?.sql).toContain(`AND ${DELIVERY_TEST?.sql}`);
    expect(captured.rowsStatement?.values).toEqual([
      [SESSION_ONE, SESSION_TWO],
      ORGANIZATION_ID,
      ...(DELIVERY_TEST?.values ?? []),
    ]);
  });

  it("counts the covered half against the DENOMINATOR population — the divisor's own predicate", async () => {
    const captured = installProbeDb({ links: BOTH_LINKS });

    await runProbe();

    expect(captured.countStatement?.sql).toContain(
      "sd.artifact_id = ANY(?::uuid[])"
    );
    expect(captured.countStatement?.sql).toContain(
      `AND ${DENOMINATOR_TEST?.sql}`
    );
    expect(captured.countStatement?.sql).toContain(
      "sd.organization_id = ?::uuid"
    );
    expect(captured.countStatement?.values).toEqual([
      [SESSION_ONE, SESSION_TWO],
      ORGANIZATION_ID,
      ...(DENOMINATOR_TEST?.values ?? []),
    ]);
    expect(captured.countStatement?.sql).not.toContain("delivery_sentinel");
  });

  it("dedupes sessions linked to more than one merged branch", async () => {
    const captured = installProbeDb({
      links: [
        prLink(SESSION_ONE, BRANCH_A, PR_A),
        prLink(SESSION_ONE, BRANCH_B, PR_B),
      ],
      rows: [{ dataRevision: 7, pendingChunkRevision: null }],
    });

    await runProbe();

    expect(captured.rowsStatement?.values).toEqual([
      [SESSION_ONE],
      ORGANIZATION_ID,
      ...(DELIVERY_TEST?.values ?? []),
    ]);
  });

  it("reports an empty cohort without reading sessions at all when no link resolves", async () => {
    const captured = installProbeDb({ links: [] });

    const counts = await runProbe();

    expect(counts).toEqual({
      numeratorSessionCount: 0,
      coveredNumeratorSessionCount: 0,
      migrationPendingSessionCount: 0,
      unrevisionedSessionCount: 0,
    });
    expect(captured.rowsStatement).toBeUndefined();
    expect(captured.countStatement).toBeUndefined();
  });
});

describe("readLocPerDollarCoverageCounts — the detectors", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("counts a staged chunk replacement as migration-pending, and a committed one as not", async () => {
    installProbeDb({
      links: BOTH_LINKS,
      rows: [
        { dataRevision: 86, pendingChunkRevision: 87 },
        { dataRevision: 87, pendingChunkRevision: null },
        { dataRevision: 87, pendingChunkRevision: null },
      ],
      coveredCount: 3,
    });

    const counts = await runProbe();

    expect(counts?.migrationPendingSessionCount).toBe(1);
    expect(counts?.numeratorSessionCount).toBe(3);
  });

  it("counts a never-revisioned session as unrevisioned, and a revisioned one as not", async () => {
    installProbeDb({
      links: BOTH_LINKS,
      rows: [
        { dataRevision: null, pendingChunkRevision: null },
        { dataRevision: 87, pendingChunkRevision: null },
        { dataRevision: 87, pendingChunkRevision: null },
      ],
      coveredCount: 3,
    });

    const counts = await runProbe();

    expect(counts?.unrevisionedSessionCount).toBe(1);
    expect(counts?.migrationPendingSessionCount).toBe(0);
  });

  it("treats a zero data revision as revisioned, not as absent", async () => {
    installProbeDb({
      links: [prLink(SESSION_ONE, BRANCH_A, PR_A)],
      rows: [{ dataRevision: 0, pendingChunkRevision: null }],
      coveredCount: 1,
    });

    const counts = await runProbe();

    expect(counts?.unrevisionedSessionCount).toBe(0);
  });

  it("returns the covered count the denominator predicate actually produced", async () => {
    installProbeDb({
      links: BOTH_LINKS,
      rows: [
        { dataRevision: 87, pendingChunkRevision: null },
        { dataRevision: 87, pendingChunkRevision: null },
      ],
      coveredCount: 1,
    });

    const counts = await runProbe();

    expect(counts?.numeratorSessionCount).toBe(2);
    expect(counts?.coveredNumeratorSessionCount).toBe(1);
  });
});

describe("readLocPerDollarCoverageCounts — degrades instead of throwing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  for (const rejectOn of ["links", "rows", "count"] as const) {
    it(`resolves null rather than rejecting when the ${rejectOn} read fails`, async () => {
      installProbeDb({ links: BOTH_LINKS, rejectOn });

      await expect(runProbe()).resolves.toBeNull();
    });
  }
});

describe("resolveNumeratorBranchCohort", () => {
  const EARLY = 1000;
  const MID = 2000;
  const LATE = 3000;
  const branches = [
    {
      branchArtifactId: BRANCH_A,
      mergedAtMs: EARLY,
      admissionKind: MergedPrBranchAdmissionKind.ExactIdentity,
      prIdentity: `${REPOSITORY}#${PR_A}`,
    },
    {
      branchArtifactId: BRANCH_B,
      mergedAtMs: MID,
      admissionKind: MergedPrBranchAdmissionKind.ExactIdentity,
      prIdentity: `${REPOSITORY}#${PR_B}`,
    },
    {
      branchArtifactId: "branch-c",
      mergedAtMs: LATE,
      admissionKind: MergedPrBranchAdmissionKind.LegacyUniqueBranch,
      prIdentity: null,
    },
  ];

  it("keeps only the branches whose PR merged inside the window, bounds inclusive", () => {
    expect([
      ...resolveNumeratorBranchCohort(branches, {
        start: EARLY,
        end: MID,
      }).keys(),
    ]).toEqual([BRANCH_A, BRANCH_B]);
  });

  it("keeps every branch when no window is selected", () => {
    expect([...resolveNumeratorBranchCohort(branches, null).keys()]).toEqual([
      BRANCH_A,
      BRANCH_B,
      "branch-c",
    ]);
  });

  it("returns nothing when no merged PR landed in the window", () => {
    expect(
      resolveNumeratorBranchCohort(branches, {
        start: LATE + 1,
        end: LATE + 2,
      }).size
    ).toBe(0);
  });

  it("carries every in-window PR identity a reused branch admitted, and only those", () => {
    const cohort = resolveNumeratorBranchCohort(
      [
        {
          branchArtifactId: BRANCH_A,
          mergedAtMs: EARLY,
          admissionKind: MergedPrBranchAdmissionKind.ExactIdentity,
          prIdentity: `${REPOSITORY}#${PR_A}`,
        },
        {
          branchArtifactId: BRANCH_A,
          mergedAtMs: LATE,
          admissionKind: MergedPrBranchAdmissionKind.ExactIdentity,
          prIdentity: `${REPOSITORY}#${PR_REUSED}`,
        },
      ],
      { start: EARLY, end: MID }
    );

    expect([...cohort.keys()]).toEqual([BRANCH_A]);
    expect([...(cohort.get(BRANCH_A)?.identities ?? [])]).toEqual([
      `${REPOSITORY}#${PR_A}`,
    ]);
    expect(cohort.get(BRANCH_A)?.legacyUniqueFallback).toBe(false);
  });

  it("records a null identity as the unique-Branch legacy fallback", () => {
    const cohort = resolveNumeratorBranchCohort(
      [
        {
          branchArtifactId: BRANCH_A,
          mergedAtMs: EARLY,
          admissionKind: MergedPrBranchAdmissionKind.LegacyUniqueBranch,
          prIdentity: null,
        },
      ],
      null
    );

    expect(cohort.get(BRANCH_A)).toEqual({
      identities: new Set(),
      legacyUniqueFallback: true,
      tierTwoUniqueBranchFallback: false,
    });
  });

  it("records a tier-two null identity separately from legacy fallback", () => {
    const cohort = resolveNumeratorBranchCohort(
      [
        {
          branchArtifactId: BRANCH_A,
          mergedAtMs: EARLY,
          admissionKind: MergedPrBranchAdmissionKind.TierTwoUniqueBranch,
          prIdentity: null,
        },
      ],
      null
    );

    expect(cohort.get(BRANCH_A)).toEqual({
      identities: new Set(),
      legacyUniqueFallback: false,
      tierTwoUniqueBranchFallback: true,
    });
  });
});

describe("readLocPerDollarCoverageCounts — a REUSED branch (ISS-7705)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const REUSED_COHORT: NumeratorBranchCohort = new Map([
    [BRANCH_A, admits(PR_A)],
  ]);
  const REUSED_LINKS = [
    prLink(SESSION_ONE, BRANCH_A, PR_A),
    prLink(SESSION_TWO, BRANCH_A, PR_REUSED),
  ];
  const REUSED_SESSIONS = new Map<string, ProbeSession>([
    [
      SESSION_ONE,
      { dataRevision: 87, pendingChunkRevision: null, covered: true },
    ],
    [
      SESSION_TWO,
      { dataRevision: null, pendingChunkRevision: null, covered: false },
    ],
  ]);

  it("measures only the sessions of the PR that was actually admitted", async () => {
    const captured = installProbeDb({
      links: REUSED_LINKS,
      sessions: REUSED_SESSIONS,
    });

    const counts = await runProbe(REUSED_COHORT);

    expect(sessionIdsIn(captured.rowsStatement)).toEqual([SESSION_ONE]);
    expect(counts?.numeratorSessionCount).toBe(1);
    expect(counts?.coveredNumeratorSessionCount).toBe(1);
  });

  it("leaves a fully covered card stating its number instead of blanking it", async () => {
    installProbeDb({ links: REUSED_LINKS, sessions: REUSED_SESSIONS });

    const coverage = foldLocPerDollarCoverage(await runProbe(REUSED_COHORT), {
      denominatorSessionCount: 1,
      costBasisCoveredUsd: 40,
      costBasisExcludedUsd: 0,
    });

    expect(coverage.state).toBe(LocPerDollarCoverageState.Complete);
    expect(coverage.excludedSessionCount).toBe(0);
  });
});

describe("readLocPerDollarCoverageCounts — chunked IN predicates (ISS-7705)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const OVER_LIMIT = LINK_BRANCH_QUERY_CHUNK_SIZE + 1;

  it("completes a cohort wider than the bind limit instead of reporting failed", async () => {
    const branchIds = Array.from(
      { length: OVER_LIMIT },
      (_unused, index) => `${BRANCH_A}-${index}`
    );
    const cohort: NumeratorBranchCohort = new Map(
      branchIds.map((branchId) => [branchId, admits(PR_A)])
    );
    const links = branchIds.map((branchId, index) =>
      prLink(`session-${index}`, branchId, PR_A)
    );
    const sessions = new Map<string, ProbeSession>(
      links.map((link, index) => [
        link.sourceId,
        {
          dataRevision: 87,
          pendingChunkRevision: null,
          covered: index % 2 === 0,
        },
      ])
    );
    const captured = installProbeDb({
      links,
      sessions,
      bindLimit: LINK_BRANCH_QUERY_CHUNK_SIZE,
    });

    const counts = await runProbe(cohort);

    expect(counts).not.toBeNull();
    expect(counts?.numeratorSessionCount).toBe(OVER_LIMIT);
    expect(counts?.coveredNumeratorSessionCount).toBe(
      Math.ceil(OVER_LIMIT / 2)
    );
    expect(
      captured.inLists.every(
        (ids) => ids.length <= LINK_BRANCH_QUERY_CHUNK_SIZE
      )
    ).toBe(true);
  });
});

describe("branch-evidence numerator cohort (ISS-7905)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function branchLink(
    sourceId: string,
    targetId: string,
    method?: string
  ): ProbeLink {
    return {
      sourceId,
      targetId,
      metadata: {
        linkKind: SessionArtifactLinkKind.SessionBranch,
        linkKinds: [SessionArtifactLinkKind.SessionBranch],
        ...(method ? { method } : {}),
      },
    };
  }

  const BRANCH_EVIDENCE_COHORT: NumeratorBranchCohort = new Map([
    [
      BRANCH_A,
      {
        identities: new Set<string>(),
        legacyUniqueFallback: false,
        tierTwoUniqueBranchFallback: true,
      },
    ],
  ]);

  it("measures EVERY session on a branch admitted by branch evidence alone", async () => {
    installProbeDb({
      links: [
        branchLink(SESSION_ONE, BRANCH_A),
        branchLink(SESSION_TWO, BRANCH_A),
      ],
      sessions: new Map([
        [
          SESSION_ONE,
          { dataRevision: 87, pendingChunkRevision: null, covered: true },
        ],
        [
          SESSION_TWO,
          { dataRevision: 87, pendingChunkRevision: null, covered: false },
        ],
      ]),
    });

    const counts = await runProbe(BRANCH_EVIDENCE_COHORT);

    expect(counts?.numeratorSessionCount).toBe(2);
    expect(counts?.coveredNumeratorSessionCount).toBe(1);
    expect(
      foldLocPerDollarCoverage(counts, {
        denominatorSessionCount: 1,
        costBasisCoveredUsd: 10,
        costBasisExcludedUsd: 0,
      }).state
    ).toBe(LocPerDollarCoverageState.Missing);
  });

  it("measures NO session when the only branch link is prose-derived", async () => {
    installProbeDb({
      links: [
        branchLink(
          SESSION_ONE,
          BRANCH_A,
          ArtifactRefMethod.BranchMentionInProse
        ),
        branchLink(SESSION_TWO, BRANCH_A, ArtifactRefMethod.PrMentionInProse),
      ],
      sessions: new Map([
        [
          SESSION_ONE,
          { dataRevision: 87, pendingChunkRevision: null, covered: true },
        ],
        [
          SESSION_TWO,
          { dataRevision: 87, pendingChunkRevision: null, covered: false },
        ],
      ]),
    });

    const counts = await runProbe(BRANCH_EVIDENCE_COHORT);

    expect(counts?.numeratorSessionCount).toBe(0);
    expect(counts?.coveredNumeratorSessionCount).toBe(0);
  });
});
