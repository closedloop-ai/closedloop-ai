import { GitHubPRState } from "@repo/api/src/types/github";
import {
  ArtifactRefMethod,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { Prisma } from "@repo/database";
import type { LimitFunction } from "p-limit";
import pLimit from "p-limit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionPopulation } from "./session-pr-links-sql";

const readRows: MergedPrRow[] = [];
let hasLinks = true;

vi.mock("./session-pr-links", async () => {
  const actual =
    await vi.importActual<typeof import("./session-pr-links")>(
      "./session-pr-links"
    );
  return {
    ...actual,
    hasMatchingSessionPrLinks: vi.fn(() => Promise.resolve(hasLinks)),
    findMergedPrsLinkedToSessions: vi.fn(
      async (
        _organizationId: string,
        _population: unknown,
        _select: unknown,
        mergedWithin: { start: number; end: number } | null = null,
        _limiter?: LimitFunction,
        continueOnSnapshot?: (
          read: unknown,
          oneAtATime: LimitFunction
        ) => Promise<unknown>
      ) => {
        const rows = readRows.filter(
          (row) =>
            mergedWithin === null ||
            (row.mergedAt !== null &&
              row.mergedAt.getTime() >= mergedWithin.start &&
              row.mergedAt.getTime() <= mergedWithin.end)
        );
        const counts = new Map(
          rows.map((row) => [
            row.branchArtifact.id,
            row.branchArtifact._count.pullRequestDetails,
          ])
        );
        const links = rows.flatMap((row) =>
          row.branchArtifact.targetLinks.map((link) => ({
            targetId: row.branchArtifact.id,
            metadata: link.metadata,
          }))
        );
        const read = {
          details: rows,
          admissionByBranchId: actual.buildSessionPrAdmissionIndex(
            links,
            counts
          ),
        };
        return {
          ...read,
          continued: await continueOnSnapshot?.(read, pLimit(1)),
        };
      }
    ),
  };
});

const {
  collectMergedPrsForScope,
  computeDeliveryMetricsFromPrs,
  resolveDeliveryMergeWindow,
} = await import("./agent-session-delivery-metrics");

async function runDeliveryMetrics(
  population: Parameters<typeof collectMergedPrsForScope>[1],
  costUsd: number | null,
  mergeWindow: Parameters<typeof computeDeliveryMetricsFromPrs>[2]
) {
  return computeDeliveryMetricsFromPrs(
    (await collectMergedPrsForScope(ORGANIZATION_ID, population)).prs,
    costUsd,
    mergeWindow
  );
}
const { findMergedPrsLinkedToSessions } = await import("./session-pr-links");

const ORGANIZATION_ID = "org-1";
const ALL_SESSIONS = markerPopulation("all");
const USER_SESSIONS = markerPopulation("user-1");

const WINDOW_START = Date.parse("2026-07-01T00:00:00Z");
const WINDOW_END = Date.parse("2026-07-31T23:59:59Z");
const IN_WINDOW_MERGE = new Date("2026-07-15T12:00:00Z");
const BEFORE_WINDOW_MERGE = new Date("2026-06-15T12:00:00Z");
const AFTER_WINDOW_MERGE = new Date("2026-08-15T12:00:00Z");

type MergedPrRow = {
  number: number | null;
  prState: string;
  mergedAt: Date | null;
  additions: number | null;
  deletions: number | null;
  isCurrent: boolean;
  lastVerifiedAt: Date | null;
  repositoryId: string | null;
  repositoryFullName: string | null;
  repository: { fullName: string } | null;
  branchArtifact: {
    id: string;
    _count: { pullRequestDetails: number };
    targetLinks: { metadata: Record<string, unknown> }[];
  };
};

type LinkedPr = {
  targetId: string;
  number: number | null;
  repositoryFullName: string | null;
  mergedAt: Date | null;
  prState?: string;
  additions?: number | null;
  deletions?: number | null;
  isCurrent?: boolean;
};

function mergedPr(pr: LinkedPr, ...alsoCurrentFor: string[]): MergedPrRow {
  const scalarMetadata =
    pr.repositoryFullName && pr.number != null
      ? {
          linkKind: SessionArtifactLinkKind.SessionPr,
          repositoryFullName: pr.repositoryFullName,
          prNumber: pr.number,
          relationTypes: [SessionPrRelationType.Created],
        }
      : { linkKind: SessionArtifactLinkKind.SessionPr };
  return {
    number: pr.number,
    prState: pr.prState ?? GitHubPRState.Merged,
    mergedAt: pr.mergedAt,
    additions: pr.additions === undefined ? 100 : pr.additions,
    deletions: pr.deletions === undefined ? 50 : pr.deletions,
    isCurrent: pr.isCurrent ?? true,
    lastVerifiedAt: new Date("2026-07-15T11:00:00.000Z"),
    repositoryId: pr.repositoryFullName ? "repo-1" : null,
    repositoryFullName: pr.repositoryFullName,
    repository: pr.repositoryFullName
      ? { fullName: pr.repositoryFullName }
      : null,
    branchArtifact: {
      id: pr.targetId,
      _count: { pullRequestDetails: 1 },
      targetLinks: [
        { metadata: scalarMetadata },
        ...alsoCurrentFor.map(() => ({ metadata: scalarMetadata })),
      ],
    },
  };
}

beforeEach(() => {
  readRows.length = 0;
  hasLinks = true;
});

describe("delivery metrics — merge-window bounding (FEA-4295)", () => {
  const population = ALL_SESSIONS;
  const window = { start: WINDOW_START, end: WINDOW_END };

  it("counts a PR merged INSIDE the selected window", async () => {
    readRows.push(
      mergedPr({
        targetId: "branch-a",
        number: 1,
        repositoryFullName: "org/repo",
        mergedAt: IN_WINDOW_MERGE,
      })
    );

    const metrics = await runDeliveryMetrics(population, 10, window);

    expect(metrics.mergedPrCount).toBe(1);
    expect(metrics.mergedLocPerDollar).not.toBeNull();
  });

  it("EXCLUDES a PR merged AFTER the selected window", async () => {
    readRows.push(
      mergedPr({
        targetId: "branch-a",
        number: 1,
        repositoryFullName: "org/repo",
        mergedAt: AFTER_WINDOW_MERGE,
      })
    );

    const metrics = await runDeliveryMetrics(population, 10, window);

    expect(metrics.mergedPrCount).toBeNull();
    expect(metrics.mergedLocPerDollar).toBeNull();
  });

  it("EXCLUDES a PR merged BEFORE the selected window", async () => {
    readRows.push(
      mergedPr({
        targetId: "branch-a",
        number: 1,
        repositoryFullName: "org/repo",
        mergedAt: BEFORE_WINDOW_MERGE,
      })
    );

    const metrics = await runDeliveryMetrics(population, 10, window);

    expect(metrics.mergedPrCount).toBeNull();
  });

  it("counts only the in-window PRs from a mixed set", async () => {
    readRows.push(
      mergedPr({
        targetId: "branch-in",
        number: 1,
        repositoryFullName: "org/repo",
        mergedAt: IN_WINDOW_MERGE,
      }),
      mergedPr({
        targetId: "branch-after",
        number: 2,
        repositoryFullName: "org/repo",
        mergedAt: AFTER_WINDOW_MERGE,
      }),
      mergedPr({
        targetId: "branch-before",
        number: 3,
        repositoryFullName: "org/repo",
        mergedAt: BEFORE_WINDOW_MERGE,
      })
    );

    const metrics = await runDeliveryMetrics(population, 10, window);

    expect(metrics.mergedPrCount).toBe(1);
  });

  it("excludes an incidental current PR outside the declared reused-branch set", async () => {
    const declaredMetadata = {
      linkKind: SessionArtifactLinkKind.SessionBranch,
      linkKinds: [SessionArtifactLinkKind.SessionPrSet],
      prRefs: [1, 2].map((prNumber) => ({
        repositoryFullName: "org/repo",
        prNumber,
        relationTypes: [SessionPrRelationType.Created],
      })),
    };
    for (const number of [1, 2, 3]) {
      const record = mergedPr({
        targetId: "branch-reused",
        number,
        repositoryFullName: "org/repo",
        mergedAt: IN_WINDOW_MERGE,
      });
      record.branchArtifact._count.pullRequestDetails = 3;
      record.branchArtifact.targetLinks = [{ metadata: declaredMetadata }];
      readRows.push(record);
    }

    const metrics = await runDeliveryMetrics(population, 10, window);

    expect(metrics.mergedPrCount).toBe(2);
  });

  it("EXCLUDES a row carrying a null mergedAt (unknown merge instant)", async () => {
    readRows.push(
      mergedPr({
        targetId: "branch-open",
        number: 1,
        repositoryFullName: "org/repo",
        mergedAt: null,
      })
    );

    const metrics = await runDeliveryMetrics(population, 10, window);

    expect(metrics.mergedPrCount).toBeNull();
  });

  it("with a null window counts ALL merged PRs regardless of merge date (all-time)", async () => {
    readRows.push(
      mergedPr({
        targetId: "branch-in",
        number: 1,
        repositoryFullName: "org/repo",
        mergedAt: IN_WINDOW_MERGE,
      }),
      mergedPr({
        targetId: "branch-after",
        number: 2,
        repositoryFullName: "org/repo",
        mergedAt: AFTER_WINDOW_MERGE,
      }),
      mergedPr({
        targetId: "branch-before",
        number: 3,
        repositoryFullName: "org/repo",
        mergedAt: BEFORE_WINDOW_MERGE,
      })
    );

    const metrics = await runDeliveryMetrics(population, 10, null);

    expect(metrics.mergedPrCount).toBe(3);
  });

  it("MEDIAN PR size is bounded to the in-window PRs and reflects their distinct LOC", async () => {
    readRows.push(
      mergedPr({
        targetId: "branch-small",
        number: 1,
        repositoryFullName: "org/repo",
        mergedAt: IN_WINDOW_MERGE,
        additions: 60,
        deletions: 40,
      }),
      mergedPr({
        targetId: "branch-mid",
        number: 2,
        repositoryFullName: "org/repo",
        mergedAt: new Date("2026-07-20T12:00:00Z"),
        additions: 200,
        deletions: 100,
      }),
      mergedPr({
        targetId: "branch-huge-after",
        number: 3,
        repositoryFullName: "org/repo",
        mergedAt: AFTER_WINDOW_MERGE,
        additions: 4000,
        deletions: 1000,
      })
    );

    const metrics = await runDeliveryMetrics(population, 10, window);

    expect(metrics.mergedPrCount).toBe(2);
    expect(metrics.medianPrSize).toBe(200);
  });

  it("counts a PR reached through several linked branches ONCE (dedup)", async () => {
    readRows.push(
      mergedPr(
        {
          targetId: "branch-shared",
          number: 7,
          repositoryFullName: "org/repo",
          mergedAt: IN_WINDOW_MERGE,
          additions: 150,
          deletions: 50,
        },
        "branch-shared-fork"
      )
    );

    const metrics = await runDeliveryMetrics(population, 10, window);

    expect(metrics.mergedPrCount).toBe(1);
    expect(metrics.medianPrSize).toBe(200);
  });

  it("counts two repo-less PRs on distinct branches separately (dedup-by-nullable trap)", async () => {
    readRows.push(
      mergedPr({
        targetId: "branch-x",
        number: 1,
        repositoryFullName: null,
        mergedAt: IN_WINDOW_MERGE,
      }),
      mergedPr({
        targetId: "branch-y",
        number: 1,
        repositoryFullName: null,
        mergedAt: IN_WINDOW_MERGE,
      })
    );

    const metrics = await runDeliveryMetrics(population, 10, window);

    expect(metrics.mergedPrCount).toBe(2);
  });

  it("includes PRs merged EXACTLY on the inclusive window boundaries (offset-bearing timestamps)", async () => {
    readRows.push(
      mergedPr({
        targetId: "branch-at-start",
        number: 1,
        repositoryFullName: "org/repo",
        mergedAt: new Date("2026-07-01T02:00:00+02:00"),
      }),
      mergedPr({
        targetId: "branch-at-end",
        number: 2,
        repositoryFullName: "org/repo",
        mergedAt: new Date("2026-07-31T18:59:59-05:00"),
      })
    );

    const metrics = await runDeliveryMetrics(population, 10, window);

    expect(metrics.mergedPrCount).toBe(2);
  });

  it("observes the SAME PRs differently across two distinct ranges (window is authoritative)", async () => {
    const rows = () => [
      mergedPr({
        targetId: "branch-july",
        number: 1,
        repositoryFullName: "org/repo",
        mergedAt: IN_WINDOW_MERGE,
      }),
      mergedPr({
        targetId: "branch-june",
        number: 2,
        repositoryFullName: "org/repo",
        mergedAt: BEFORE_WINDOW_MERGE,
      }),
    ];

    readRows.push(...rows());
    const july = await runDeliveryMetrics(population, 10, window);
    expect(july.mergedPrCount).toBe(1);

    readRows.length = 0;
    readRows.push(...rows());
    const juneWindow = {
      start: Date.parse("2026-06-01T00:00:00Z"),
      end: Date.parse("2026-06-30T23:59:59Z"),
    };
    const june = await runDeliveryMetrics(population, 10, juneWindow);
    expect(june.mergedPrCount).toBe(1);
  });

  it("keeps the LOC/$ denominator non-zero for a bounded window (synthetic cost session stays in-window)", async () => {
    readRows.push(
      mergedPr({
        targetId: "branch-in",
        number: 1,
        repositoryFullName: "org/repo",
        mergedAt: IN_WINDOW_MERGE,
        additions: 800,
        deletions: 200,
      })
    );

    const metrics = await runDeliveryMetrics(population, 5, window);

    expect(metrics.mergedLocPerDollar).toBeCloseTo(200, 5);
  });
});

describe("delivery metrics — the measured-zero rule on the LIVE path (ISS-9980)", () => {
  const population = ALL_SESSIONS;
  const window = { start: WINDOW_START, end: WINDOW_END };

  it("divides an enriched zero-line merged cohort into a real 0 rather than NOT AVAILABLE", async () => {
    readRows.push(
      mergedPr({
        targetId: "branch-a",
        number: 1,
        repositoryFullName: "org/repo",
        mergedAt: IN_WINDOW_MERGE,
        additions: 0,
        deletions: 0,
      })
    );

    const metrics = await runDeliveryMetrics(population, 5, window);

    expect(metrics.mergedPrCount).toBe(1);
    expect(metrics.mergedLocPerDollar).toBe(0);
  });

  it("reports NOT AVAILABLE when the zero is only an UN-ENRICHED merged PR folding in as 0", async () => {
    readRows.push(
      mergedPr({
        targetId: "branch-a",
        number: 1,
        repositoryFullName: "org/repo",
        mergedAt: IN_WINDOW_MERGE,
        additions: null,
        deletions: null,
      })
    );

    const metrics = await runDeliveryMetrics(population, 5, window);

    expect(metrics.mergedPrCount).toBe(1);
    expect(metrics.mergedLocPerDollar).toBeNull();
  });

  it("keeps the accepted understatement when a POSITIVE sum is only partly enriched", async () => {
    readRows.push(
      mergedPr({
        targetId: "branch-a",
        number: 1,
        repositoryFullName: "org/repo",
        mergedAt: IN_WINDOW_MERGE,
        additions: 400,
        deletions: 100,
      }),
      mergedPr({
        targetId: "branch-b",
        number: 2,
        repositoryFullName: "org/repo",
        mergedAt: IN_WINDOW_MERGE,
        additions: null,
        deletions: null,
      })
    );

    const metrics = await runDeliveryMetrics(population, 5, window);

    expect(metrics.mergedPrCount).toBe(2);
    expect(metrics.mergedLocPerDollar).toBeCloseTo(100, 5);
  });
});

describe("delivery metrics — scan scoping (ISS-4549 / ISS-6028)", () => {
  const window = { start: WINDOW_START, end: WINDOW_END };

  it("reads merged PRs semi-joined through the links, not the session rows", async () => {
    const population = USER_SESSIONS;
    vi.mocked(findMergedPrsLinkedToSessions).mockClear();
    readRows.push(
      mergedPr({
        targetId: "branch-a",
        number: 1,
        repositoryFullName: "org/repo",
        mergedAt: IN_WINDOW_MERGE,
      })
    );

    await runDeliveryMetrics(population, 10, window);

    expect(vi.mocked(findMergedPrsLinkedToSessions).mock.calls[0]?.[0]).toBe(
      ORGANIZATION_ID
    );
    expect(vi.mocked(findMergedPrsLinkedToSessions).mock.calls[0]?.[1]).toEqual(
      population
    );
  });

  it("skips the PR read entirely when the scope carries no session→PR links", async () => {
    hasLinks = false;
    vi.mocked(findMergedPrsLinkedToSessions).mockClear();

    const metrics = await runDeliveryMetrics(ALL_SESSIONS, 10, window);

    expect(vi.mocked(findMergedPrsLinkedToSessions)).not.toHaveBeenCalled();
    expect(metrics.mergedPrCount).toBeNull();
  });
});

describe("resolveDeliveryMergeWindow (FEA-4295)", () => {
  it("returns null when NEITHER bound is set (all-time)", () => {
    expect(resolveDeliveryMergeWindow(undefined, undefined)).toBeNull();
  });

  it("bounds both sides when both dates are set", () => {
    const result = resolveDeliveryMergeWindow(
      "2026-07-01T00:00:00Z",
      "2026-07-31T23:59:59Z"
    );

    expect(result).toEqual({
      start: Date.parse("2026-07-01T00:00:00Z"),
      end: Date.parse("2026-07-31T23:59:59Z"),
    });
  });

  it("leaves the upper side open when only startDate is set", () => {
    const result = resolveDeliveryMergeWindow(
      "2026-07-01T00:00:00Z",
      undefined
    );

    expect(result).toEqual({
      start: Date.parse("2026-07-01T00:00:00Z"),
      end: Number.MAX_SAFE_INTEGER,
    });
  });

  it("leaves the lower side open at 0 when only endDate is set", () => {
    const result = resolveDeliveryMergeWindow(
      undefined,
      "2026-07-31T23:59:59Z"
    );

    expect(result).toEqual({
      start: 0,
      end: Date.parse("2026-07-31T23:59:59Z"),
    });
  });

  it("treats an unparseable bound as absent (degrades to a wider window)", () => {
    expect(resolveDeliveryMergeWindow("not-a-date", "also-bad")).toBeNull();
    expect(
      resolveDeliveryMergeWindow("not-a-date", "2026-07-31T23:59:59Z")
    ).toEqual({
      start: 0,
      end: Date.parse("2026-07-31T23:59:59Z"),
    });
  });
});

describe("delivery metrics — branch-linked evidence (ISS-7905)", () => {
  const population = ALL_SESSIONS;
  const window = { start: WINDOW_START, end: WINDOW_END };

  function branchLinkedPr(pr: LinkedPr, method?: string): MergedPrRow {
    const row = mergedPr(pr);
    return {
      ...row,
      branchArtifact: {
        ...row.branchArtifact,
        targetLinks: [
          {
            metadata: {
              linkKind: SessionArtifactLinkKind.SessionBranch,
              linkKinds: [SessionArtifactLinkKind.SessionBranch],
              ...(method ? { method } : {}),
            },
          },
        ],
      },
    };
  }

  it("counts branch-linked merged PRs and only the qualifying ones", async () => {
    readRows.push(
      branchLinkedPr({
        targetId: "branch-installation-free",
        number: 1,
        repositoryFullName: null,
        mergedAt: IN_WINDOW_MERGE,
      }),
      branchLinkedPr({
        targetId: "branch-late",
        number: 2,
        repositoryFullName: null,
        mergedAt: AFTER_WINDOW_MERGE,
      }),
      branchLinkedPr(
        {
          targetId: "branch-prose",
          number: 3,
          repositoryFullName: null,
          mergedAt: IN_WINDOW_MERGE,
        },
        ArtifactRefMethod.BranchMentionInProse
      )
    );

    const metrics = await runDeliveryMetrics(population, 10, window);

    expect(metrics).toEqual({
      mergedPrCount: 1,
      medianPrSize: 150,
      mergedLocPerDollar: 15,
    });
  });

  it("still reports no data when the only branch evidence is prose", async () => {
    readRows.push(
      branchLinkedPr(
        {
          targetId: "branch-prose",
          number: 3,
          repositoryFullName: "org/repo",
          mergedAt: IN_WINDOW_MERGE,
        },
        ArtifactRefMethod.PrMentionInProse
      )
    );

    expect(await runDeliveryMetrics(population, 10, window)).toEqual({
      mergedPrCount: null,
      medianPrSize: null,
      mergedLocPerDollar: null,
    });
  });
});

describe("delivery metrics — merge-window read bound (ISS-9924)", () => {
  const population = USER_SESSIONS;

  it("forwards the merge window to the PR-side read", async () => {
    const window = { start: WINDOW_START, end: WINDOW_END };
    vi.mocked(findMergedPrsLinkedToSessions).mockClear();

    await collectMergedPrsForScope(ORGANIZATION_ID, population, window);

    expect(vi.mocked(findMergedPrsLinkedToSessions).mock.calls[0]?.[3]).toEqual(
      window
    );
  });

  it("reads every merged PR when the caller names no window", async () => {
    vi.mocked(findMergedPrsLinkedToSessions).mockClear();

    await collectMergedPrsForScope(ORGANIZATION_ID, population);

    expect(
      vi.mocked(findMergedPrsLinkedToSessions).mock.calls[0]?.[3]
    ).toBeNull();
  });

  it("gives the current window the same count whether or not the read also spans the prior one", async () => {
    const current = { start: WINDOW_START, end: WINDOW_END };
    const spanWithPrior = {
      start: Date.parse("2026-06-01T00:00:00Z"),
      end: WINDOW_END,
    };
    for (const mergedAt of [BEFORE_WINDOW_MERGE, IN_WINDOW_MERGE]) {
      const row = mergedPr({
        targetId: "branch-shared",
        number: 7,
        repositoryFullName: null,
        mergedAt,
      });
      row.branchArtifact._count.pullRequestDetails = 2;
      readRows.push(row);
    }

    const currentOnly = computeDeliveryMetricsFromPrs(
      (await collectMergedPrsForScope(ORGANIZATION_ID, population, current))
        .prs,
      null,
      current
    );
    const spanned = computeDeliveryMetricsFromPrs(
      (
        await collectMergedPrsForScope(
          ORGANIZATION_ID,
          population,
          spanWithPrior
        )
      ).prs,
      null,
      current
    );

    expect([currentOnly.mergedPrCount, spanned.mergedPrCount]).toEqual([
      null,
      null,
    ]);
  });
});

function markerPopulation(tag: string): SessionPopulation {
  return {
    containsSql: (sessionId) =>
      Prisma.sql`cohort_contains(${sessionId}, ${tag})`,
  };
}
