import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BranchCanonicalDivergenceEvent,
  type BranchCanonicalPullRequestDetail,
  BranchCanonicalPullRequestSource,
  branchCandidatePullRequests,
  branchHasAnyPullRequestWhere,
  branchHasNoPullRequestWhere,
  branchOwnsPullRequestDetail,
  drainBranchCanonicalDivergenceEmissions,
  reportBranchCanonicalPointerDivergence,
  reportBranchCanonicalPullRequestAmbiguity,
  resetBranchCanonicalDivergenceThrottle,
  resolveBranchCanonicalPullRequestId,
  tombstonedRepositoryWhere,
} from "./branch-canonical-pull-request";
import { isEmptyPullRequestStub } from "./pull-request-current-promotion";

const logWarn = vi.hoisted(() => vi.fn());
vi.mock("@repo/observability/log", () => ({
  log: { warn: logWarn, info: vi.fn(), error: vi.fn() },
}));

type Detail = BranchCanonicalPullRequestDetail;

function detail(overrides: Partial<Detail> = {}): Detail {
  return {
    id: "pr-1",
    fetchMechanism: "webhook",
    githubId: "gh-1",
    additions: 1,
    deletions: 1,
    changedFiles: 1,
    prState: "OPEN",
    isDraft: false,
    title: "Add a thing",
    reviewDecision: null,
    githubCreatedAt: new Date("2026-08-01T00:00:00.000Z"),
    closedAt: null,
    mergedAt: null,
    ...overrides,
  };
}

function desktopLiveDetail(overrides: Partial<Detail> = {}): Detail {
  return detail({
    id: "desktop-live",
    fetchMechanism: "desktop_cli",
    githubId: null,
    ...overrides,
  });
}

function providerMergedDetail(overrides: Partial<Detail> = {}): Detail {
  return detail({
    id: "provider-merged",
    prState: "MERGED",
    mergedAt: new Date("2026-07-01T00:00:00.000Z"),
    ...overrides,
  });
}

function providerFactlessStub(overrides: Partial<Detail> = {}): Detail {
  return detail({
    id: "provider-stub",
    githubId: "gh-stub",
    additions: null,
    deletions: null,
    changedFiles: null,
    title: null,
    reviewDecision: null,
    isDraft: false,
    prState: "OPEN",
    githubCreatedAt: null,
    closedAt: null,
    mergedAt: null,
    ...overrides,
  });
}

const STUB = detail({
  id: "stub-1",
  fetchMechanism: null,
  githubId: null,
  additions: null,
  deletions: null,
  changedFiles: null,
});

beforeEach(() => {
  logWarn.mockClear();
  resetBranchCanonicalDivergenceThrottle();
});

describe("resolveBranchCanonicalPullRequestId", () => {
  it("resolves a valid pointer, flagging divergence when the owned set disagrees", () => {
    const resolved = resolveBranchCanonicalPullRequestId({
      currentPullRequestDetailId: "pr-1",
      pullRequestDetails: [detail(), desktopLiveDetail({ id: "pr-2" })],
      ownedSetSelectedId: "pr-2",
    });
    expect(resolved).toEqual({
      id: "pr-1",
      pointerId: "pr-1",
      source: BranchCanonicalPullRequestSource.Pointer,
      pointerDivergedFromOwnedSet: true,
      ambiguous: false,
    });
  });

  it("does not flag divergence when pointer and owned set agree", () => {
    const resolved = resolveBranchCanonicalPullRequestId({
      currentPullRequestDetailId: "pr-1",
      pullRequestDetails: [detail()],
      ownedSetSelectedId: "pr-1",
    });
    expect(resolved.pointerDivergedFromOwnedSet).toBe(false);
    expect(resolved.source).toBe(BranchCanonicalPullRequestSource.Pointer);
  });

  it("falls back to the owned-set selection over an empty-stub pointer", () => {
    const resolved = resolveBranchCanonicalPullRequestId({
      currentPullRequestDetailId: "stub-1",
      pullRequestDetails: [STUB, detail({ id: "pr-2" })],
      ownedSetSelectedId: "pr-2",
    });
    expect(resolved).toEqual({
      id: "pr-2",
      pointerId: null,
      source: BranchCanonicalPullRequestSource.OwnedSet,
      pointerDivergedFromOwnedSet: false,
      ambiguous: false,
    });
  });

  it("falls back when the pointer names a row the branch does not own", () => {
    const resolved = resolveBranchCanonicalPullRequestId({
      currentPullRequestDetailId: "foreign-pr",
      pullRequestDetails: [detail({ id: "pr-2" })],
      ownedSetSelectedId: "pr-2",
    });
    expect(resolved.id).toBe("pr-2");
    expect(resolved.source).toBe(BranchCanonicalPullRequestSource.OwnedSet);
  });

  it("keeps a live fact-carrying pointer over an older terminal provider row", () => {
    const resolved = resolveBranchCanonicalPullRequestId({
      currentPullRequestDetailId: "desktop-live",
      pullRequestDetails: [desktopLiveDetail(), providerMergedDetail()],
      ownedSetSelectedId: "provider-merged",
    });
    expect(resolved.id).toBe("desktop-live");
    expect(resolved.source).toBe(BranchCanonicalPullRequestSource.Pointer);
    expect(resolved.ambiguous).toBe(false);
    expect(resolved.pointerDivergedFromOwnedSet).toBe(true);
  });

  it("keeps a fact-carrying pointer over a factless provider stub", () => {
    const resolved = resolveBranchCanonicalPullRequestId({
      currentPullRequestDetailId: "desktop-live",
      pullRequestDetails: [desktopLiveDetail(), providerFactlessStub()],
      ownedSetSelectedId: "provider-stub",
    });
    expect(resolved.id).toBe("desktop-live");
    expect(resolved.source).toBe(BranchCanonicalPullRequestSource.Pointer);
    expect(resolved.ambiguous).toBe(false);
  });

  it("drops a factless provider-authoritative pointer for a live fact-carrying row", () => {
    const resolved = resolveBranchCanonicalPullRequestId({
      currentPullRequestDetailId: "provider-stub",
      pullRequestDetails: [providerFactlessStub(), desktopLiveDetail()],
      ownedSetSelectedId: "desktop-live",
    });
    expect(resolved.id).toBe("desktop-live");
    expect(resolved.source).toBe(BranchCanonicalPullRequestSource.OwnedSet);
    expect(resolved.ambiguous).toBe(false);
    expect(resolved.pointerId).toBe("provider-stub");
  });

  it("gives a live provider row the tie-break over an equally suitable pointer", () => {
    const resolved = resolveBranchCanonicalPullRequestId({
      currentPullRequestDetailId: "desktop-live",
      pullRequestDetails: [
        desktopLiveDetail(),
        detail({ id: "provider-live" }),
      ],
      ownedSetSelectedId: "provider-live",
    });
    expect(resolved.id).toBe("provider-live");
    expect(resolved.source).toBe(BranchCanonicalPullRequestSource.OwnedSet);
    expect(resolved.pointerId).toBe("desktop-live");
    expect(resolved.ambiguous).toBe(false);
  });

  it("promotes a live owned-set row over a terminal pointer of equal authority", () => {
    const resolved = resolveBranchCanonicalPullRequestId({
      currentPullRequestDetailId: "provider-merged",
      pullRequestDetails: [
        providerMergedDetail(),
        detail({ id: "provider-live" }),
      ],
      ownedSetSelectedId: "provider-live",
    });
    expect(resolved.id).toBe("provider-live");
    expect(resolved.source).toBe(BranchCanonicalPullRequestSource.OwnedSet);
  });

  it("preserves the projection and flags ambiguity when neither term breaks the tie", () => {
    const resolved = resolveBranchCanonicalPullRequestId({
      currentPullRequestDetailId: "provider-live-a",
      pullRequestDetails: [
        detail({ id: "provider-live-a" }),
        detail({ id: "provider-live-b", githubId: "gh-2" }),
      ],
      ownedSetSelectedId: "provider-live-b",
    });
    expect(resolved.id).toBe("provider-live-a");
    expect(resolved.source).toBe(BranchCanonicalPullRequestSource.Pointer);
    expect(resolved.ambiguous).toBe(true);
    expect(resolved.pointerId).toBe("provider-live-a");
  });

  it("flags ambiguity when two equally suitable rows are both unauthoritative", () => {
    const resolved = resolveBranchCanonicalPullRequestId({
      currentPullRequestDetailId: "desktop-live",
      pullRequestDetails: [
        desktopLiveDetail(),
        desktopLiveDetail({ id: "desktop-live-2" }),
      ],
      ownedSetSelectedId: "desktop-live-2",
    });
    expect(resolved.id).toBe("desktop-live");
    expect(resolved.ambiguous).toBe(true);
  });

  it("resolves none when there is no pointer and no owned-set selection", () => {
    const resolved = resolveBranchCanonicalPullRequestId({
      currentPullRequestDetailId: null,
      pullRequestDetails: [],
      ownedSetSelectedId: null,
    });
    expect(resolved).toEqual({
      id: null,
      pointerId: null,
      source: BranchCanonicalPullRequestSource.None,
      pointerDivergedFromOwnedSet: false,
      ambiguous: false,
    });
  });
});

describe("isEmptyPullRequestStub", () => {
  it("classifies the all-null shape as a stub and any populated field as real", () => {
    expect(isEmptyPullRequestStub(STUB)).toBe(true);
    for (const key of [
      "fetchMechanism",
      "githubId",
      "additions",
      "deletions",
      "changedFiles",
    ] as const) {
      const nonNull = key === "fetchMechanism" || key === "githubId" ? "x" : 1;
      expect(isEmptyPullRequestStub({ ...STUB, [key]: nonNull })).toBe(false);
    }
  });
});

describe("has-a-PR predicates", () => {
  it("keys on owned rows, never the pointer, and the two buckets are exact negations", () => {
    expect(branchHasAnyPullRequestWhere()).toEqual({
      artifact: { is: { pullRequestDetails: { some: {} } } },
    });
    expect(branchHasNoPullRequestWhere()).toEqual({
      artifact: { is: { pullRequestDetails: { none: {} } } },
    });
  });
});

describe("reportBranchCanonicalPointerDivergence", () => {
  it("emits the monitored divergence event with the repair coordinates", () => {
    reportBranchCanonicalPointerDivergence({
      organizationId: "org-1",
      branchArtifactId: "branch-1",
      pointerId: "pr-1",
      ownedSetSelectedId: "pr-2",
    });
    expect(logWarn).toHaveBeenCalledWith(
      "branch canonical pointer diverged from owned-set selection",
      {
        event: BranchCanonicalDivergenceEvent.PointerDivergence,
        organizationId: "org-1",
        branchArtifactId: "branch-1",
        pointerId: "pr-1",
        ownedSetSelectedId: "pr-2",
      }
    );
  });
});

describe("reportBranchCanonicalPullRequestAmbiguity", () => {
  it("emits the monitored ambiguity event with both candidate ids", () => {
    reportBranchCanonicalPullRequestAmbiguity({
      organizationId: "org-1",
      branchArtifactId: "branch-1",
      pointerId: "pr-1",
      ownedSetSelectedId: "pr-2",
    });
    expect(logWarn).toHaveBeenCalledWith(
      "branch canonical pull request selection is ambiguous",
      {
        event: BranchCanonicalDivergenceEvent.PullRequestAmbiguity,
        organizationId: "org-1",
        branchArtifactId: "branch-1",
        pointerId: "pr-1",
        ownedSetSelectedId: "pr-2",
      }
    );
  });
});

describe("branchCandidatePullRequests (ISS-8521)", () => {
  const pointerRow = { number: 10 };
  const ownedA = { number: 20 };
  const ownedB = { number: 21 };
  const ownedC = { number: 22 };

  it("yields nothing when the branch has no pointer and owns no pull requests", () => {
    expect(
      branchCandidatePullRequests({ currentPullRequestDetail: null }, [])
    ).toEqual([]);
  });

  it("yields the pointer ahead of a single owned row", () => {
    expect(
      branchCandidatePullRequests({ currentPullRequestDetail: pointerRow }, [
        ownedA,
      ])
    ).toEqual([pointerRow, ownedA]);
  });

  it("yields every owned row, in order, behind the pointer", () => {
    expect(
      branchCandidatePullRequests({ currentPullRequestDetail: pointerRow }, [
        ownedA,
        ownedB,
        ownedC,
      ])
    ).toEqual([pointerRow, ownedA, ownedB, ownedC]);
  });

  it("yields every owned row and no empty slot when the branch has no pointer", () => {
    expect(
      branchCandidatePullRequests({ currentPullRequestDetail: null }, [
        ownedA,
        ownedB,
      ])
    ).toEqual([ownedA, ownedB]);
  });

  it("repeats a pointer row the owned set also carries", () => {
    const result = branchCandidatePullRequests(
      { currentPullRequestDetail: ownedA },
      [ownedA, ownedB]
    );

    expect(result).toHaveLength(3);
    expect(result[0]).toBe(ownedA);
    expect(result[1]).toBe(ownedA);
    expect(result[2]).toBe(ownedB);
  });

  it("keeps a pointer row the owned set does not carry", () => {
    const result = branchCandidatePullRequests(
      { currentPullRequestDetail: pointerRow },
      [ownedA, ownedB]
    );

    expect(result).toHaveLength(3);
    expect(result[0]).toBe(pointerRow);
    expect(result.includes(pointerRow)).toBe(true);
  });

  it("yields the owned rows when the row carries no branch relation", () => {
    expect(branchCandidatePullRequests(null, [ownedA])).toEqual([ownedA]);
    expect(branchCandidatePullRequests(undefined, [ownedA])).toEqual([ownedA]);
  });

  it("yields the pointer when the owned set was not hydrated", () => {
    expect(
      branchCandidatePullRequests(
        { currentPullRequestDetail: pointerRow },
        null
      )
    ).toEqual([pointerRow]);
    expect(
      branchCandidatePullRequests(
        { currentPullRequestDetail: pointerRow },
        undefined
      )
    ).toEqual([pointerRow]);
  });
});

describe("canonical divergence emission bound (ISS-8902)", () => {
  const signal = {
    organizationId: "org-1",
    branchArtifactId: "branch-1",
    pointerId: "pr-1",
    ownedSetSelectedId: "pr-2",
  };

  function detailEvents(): string[] {
    return logWarn.mock.calls
      .map(([, payload]) => payload?.event)
      .filter(
        (event: unknown): event is string =>
          typeof event === "string" && !event.endsWith("_suppressed")
      );
  }

  it("emits one detail record per key per window and suppresses the repeats", () => {
    for (let poll = 0; poll < 5; poll++) {
      reportBranchCanonicalPointerDivergence(signal);
    }

    expect(detailEvents()).toEqual([
      BranchCanonicalDivergenceEvent.PointerDivergence,
    ]);
  });

  it("bounds the ambiguity signal too, on its own budget so neither starves the other", () => {
    reportBranchCanonicalPointerDivergence(signal);
    reportBranchCanonicalPullRequestAmbiguity(signal);
    reportBranchCanonicalPointerDivergence(signal);
    reportBranchCanonicalPullRequestAmbiguity(signal);

    expect(detailEvents()).toEqual([
      BranchCanonicalDivergenceEvent.PointerDivergence,
      BranchCanonicalDivergenceEvent.PullRequestAmbiguity,
    ]);
  });

  it("keys on the branch, so a second diverging branch is still reported", () => {
    reportBranchCanonicalPointerDivergence(signal);
    reportBranchCanonicalPointerDivergence({
      ...signal,
      branchArtifactId: "branch-2",
    });

    expect(detailEvents()).toHaveLength(2);
  });

  it("bounds the detail stream per organization, not only per branch", () => {
    for (let branch = 0; branch < 25; branch++) {
      reportBranchCanonicalPointerDivergence({
        ...signal,
        branchArtifactId: `branch-${branch}`,
      });
    }

    expect(detailEvents()).toHaveLength(20);
  });

  it("keeps the org ceiling per signal and per org, so neither starves the other", () => {
    for (let branch = 0; branch < 25; branch++) {
      reportBranchCanonicalPointerDivergence({
        ...signal,
        branchArtifactId: `branch-${branch}`,
      });
    }

    reportBranchCanonicalPointerDivergence({
      ...signal,
      organizationId: "org-2",
      branchArtifactId: "branch-0",
    });
    reportBranchCanonicalPullRequestAmbiguity({
      ...signal,
      branchArtifactId: "branch-0",
    });

    expect(detailEvents()).toHaveLength(22);
  });

  it("spends the org ceiling on distinct branches, never on one branch's poll loop", () => {
    for (let poll = 0; poll < 50; poll++) {
      reportBranchCanonicalPointerDivergence(signal);
    }
    for (let branch = 0; branch < 19; branch++) {
      reportBranchCanonicalPointerDivergence({
        ...signal,
        branchArtifactId: `other-${branch}`,
      });
    }

    expect(detailEvents()).toHaveLength(20);
  });

  it("recovers the org-refused occurrences as a rollup rather than discarding them", () => {
    for (let branch = 0; branch < 23; branch++) {
      reportBranchCanonicalPointerDivergence({
        ...signal,
        branchArtifactId: `branch-${branch}`,
      });
    }

    drainBranchCanonicalDivergenceEmissions(Date.now() + 120_000);

    const rollup = logWarn.mock.calls.find(
      ([event]) =>
        event === "branch_canonical_pointer_divergence_org_budget_suppressed"
    );
    expect(rollup?.[1]).toMatchObject({
      organizationId: "org-1",
      suppressed: 3,
    });
    expect(rollup?.[1]).not.toHaveProperty("branchArtifactId");
  });

  it("recovers the suppressed occurrences as a rollup rather than discarding them", () => {
    for (let poll = 0; poll < 4; poll++) {
      reportBranchCanonicalPointerDivergence(signal);
    }

    drainBranchCanonicalDivergenceEmissions(Date.now() + 120_000);

    const rollup = logWarn.mock.calls.find(
      ([event]) => event === "branch_canonical_pointer_divergence_suppressed"
    );
    expect(rollup?.[1]).toMatchObject({
      organizationId: "org-1",
      branchArtifactId: "branch-1",
      suppressed: 3,
    });
  });
});

describe("branchOwnsPullRequestDetail", () => {
  it("accepts a reinstall split: one repository, two installation rows", () => {
    expect(
      branchOwnsPullRequestDetail(
        {
          repositoryFullName: "acme/web",
          repository: { fullName: "Acme/Web", githubRepoId: "42" },
        },
        {
          repositoryFullName: "acme/web",
          repository: { fullName: "acme/web", githubRepoId: "42" },
        }
      )
    ).toBe(true);
  });

  it("rejects two same-named repositories with different provider ids", () => {
    expect(
      branchOwnsPullRequestDetail(
        {
          repositoryFullName: "acme/web",
          repository: { fullName: "acme/web", githubRepoId: "42" },
        },
        {
          repositoryFullName: "acme/web",
          repository: { fullName: "acme/web", githubRepoId: "99" },
        }
      )
    ).toBe(false);
  });

  it("follows the provider id across a rename", () => {
    expect(
      branchOwnsPullRequestDetail(
        {
          repositoryFullName: "acme/web",
          repository: { fullName: "acme/web", githubRepoId: "42" },
        },
        {
          repositoryFullName: "acme/webapp",
          repository: { fullName: "acme/webapp", githubRepoId: "42" },
        }
      )
    ).toBe(true);
  });

  it("falls back to the name only when a side has no provider id", () => {
    expect(
      branchOwnsPullRequestDetail(
        {
          repositoryFullName: "acme/web",
          repository: { fullName: "acme/web", githubRepoId: "42" },
        },
        { repositoryFullName: "acme/web", repository: null }
      )
    ).toBe(true);
    expect(
      branchOwnsPullRequestDetail(
        {
          repositoryFullName: "acme/web",
          repository: { fullName: "acme/web", githubRepoId: "42" },
        },
        { repositoryFullName: "acme/api", repository: null }
      )
    ).toBe(false);
  });

  it("normalizes case and a .git suffix on either side", () => {
    expect(
      branchOwnsPullRequestDetail(
        { repositoryFullName: "Acme/Web.git", repository: null },
        { repositoryFullName: "acme/web", repository: null }
      )
    ).toBe(true);
  });

  it("prefers the installation relation over the denormalized column", () => {
    expect(
      branchOwnsPullRequestDetail(
        {
          repositoryFullName: "acme/old-name",
          repository: { fullName: "acme/web" },
        },
        { repositoryFullName: "acme/web", repository: { fullName: "acme/web" } }
      )
    ).toBe(true);
  });

  it("still rejects a different repository", () => {
    expect(
      branchOwnsPullRequestDetail(
        {
          repositoryFullName: "acme/web",
          repository: { fullName: "acme/web" },
        },
        { repositoryFullName: "acme/api", repository: { fullName: "acme/api" } }
      )
    ).toBe(false);
  });

  it("rejects a row that names no repository at all", () => {
    expect(
      branchOwnsPullRequestDetail(
        { repositoryFullName: null, repository: null },
        { repositoryFullName: "acme/web", repository: null }
      )
    ).toBe(false);
    expect(
      branchOwnsPullRequestDetail(
        { repositoryFullName: "acme/web", repository: null },
        { repositoryFullName: null, repository: null }
      )
    ).toBe(false);
    expect(
      branchOwnsPullRequestDetail(
        { repositoryFullName: null, repository: null },
        { repositoryFullName: null, repository: null }
      )
    ).toBe(false);
  });
});

describe("tombstonedRepositoryWhere", () => {
  it("uses the provider repository id across renames", () => {
    expect(
      tombstonedRepositoryWhere({
        fullName: "acme/renamed",
        githubRepoId: "42",
      })
    ).toEqual({ removedAt: { not: null }, githubRepoId: "42" });
  });

  it("falls back to the normalized name without a provider repository id", () => {
    expect(tombstonedRepositoryWhere({ fullName: "Acme/Web.git" })).toEqual({
      removedAt: { not: null },
      fullName: { equals: "acme/web", mode: "insensitive" },
    });
  });
});
