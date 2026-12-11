import { BranchTagAvailability } from "@repo/api/src/types/branch";
import {
  BranchListFacetAvailability,
  type BranchListFacets,
  RETIRED_BRANCH_LIST_COLLABORATORS_FILTER,
} from "@repo/api/src/types/branch-list-contract";
import { PRIORITY_FILTER_VALUES } from "@repo/api/src/types/priority-filter";
import { describe, expect, it, vi } from "vitest";
import {
  branchFilterFacetGroups,
  branchServerFacetGroups,
  legacyBranchFilterFacetGroups,
} from "../branch-filter-adapter";
import { repositoryDisplayLabels } from "../branch-repository-display-labels";
import {
  BranchFilterFacet,
  type BranchFilters,
  BranchLastActiveRange,
  type BranchRow,
  BranchRowStatus,
  DEFAULT_BRANCH_FILTERS,
  filterBranchRows,
  lastActiveRange,
} from "../branch-row";
import {
  BranchSortDir,
  BranchSortKey,
  sortBranchRows,
} from "../branch-sort-group";

function row(overrides: Partial<BranchRow>): BranchRow {
  return {
    id: "branch-1",
    branchName: "feature/one",
    baseBranch: "main",
    repo: "closedloop-ai/closedloop-ai",
    owner: "Daveth Oakhurst",
    ownerKey: "github:daveth",
    collaborators: [],
    tags: [],
    tagAvailability: BranchTagAvailability.Available,
    status: BranchRowStatus.Open,
    prNumber: null,
    prTitle: null,
    prUrl: null,
    prRepo: null,
    prState: null,
    checksPassed: null,
    checksTotal: null,
    checksStatus: null,
    behind: null,
    ahead: null,
    additions: 10,
    deletions: 5,
    sessionCount: 0,
    commentCount: null,
    lastActivityLabel: "1 hour ago",
    lastActivityAt: "2026-08-05T12:00:00.000Z",
    canonicalIdentity: "artifact:branch-1",
    ...overrides,
  };
}

describe("approved Branches List contract", () => {
  it("filters owner by stable identity and ANDs PR and tag facets", () => {
    const matching = row({
      prNumber: 42,
      prRepo: "closedloop-ai/closedloop-ai",
      tags: [{ id: "tag-ui", name: "UI", color: "blue" }],
    });
    const filters: BranchFilters = {
      ...DEFAULT_BRANCH_FILTERS,
      owners: ["github:daveth"],
      pullRequests: ["linked"],
      tags: ["tag-ui"],
    };

    expect(
      filterBranchRows([matching, row({ id: "branch-2" })], filters, {
        approved: true,
      }).map((item) => item.id)
    ).toEqual(["branch-1"]);
  });

  it("keeps unavailable Last active values last in both sort directions", () => {
    const unavailable = row({
      id: "missing",
      lastActivityAt: undefined,
      canonicalIdentity: "artifact:missing",
    });
    const older = row({
      id: "older",
      lastActivityAt: "2026-08-01T12:00:00.000Z",
      canonicalIdentity: "artifact:older",
    });
    const newer = row({
      id: "newer",
      lastActivityAt: "2026-08-04T12:00:00.000Z",
      canonicalIdentity: "artifact:newer",
    });

    expect(
      sortBranchRows(
        [unavailable, older, newer],
        BranchSortKey.LastActivity,
        BranchSortDir.Asc
      ).map((item) => item.id)
    ).toEqual(["older", "newer", "missing"]);
    expect(
      sortBranchRows(
        [unavailable, older, newer],
        BranchSortKey.LastActivity,
        BranchSortDir.Desc
      ).map((item) => item.id)
    ).toEqual(["newer", "older", "missing"]);
  });

  it("uses one half-open Last active bucket and rejects future or malformed values", () => {
    const now = Date.parse("2026-08-05T13:00:00.000Z");

    expect(lastActiveRange("2026-08-05T12:00:00.001Z", now)).toBe(
      BranchLastActiveRange.WithinLastHour
    );
    expect(lastActiveRange("2026-08-05T12:00:00.000Z", now)).toBe(
      BranchLastActiveRange.OneToSixHours
    );
    expect(lastActiveRange("2026-08-05T06:00:00.000Z", now)).toBe(
      BranchLastActiveRange.SevenToTwentyFourHours
    );
    expect(lastActiveRange("2026-08-04T13:00:00.000Z", now)).toBe(
      BranchLastActiveRange.OneDayOrMore
    );
    expect(lastActiveRange("2026-08-06T13:00:00.000Z", now)).toBeNull();
    expect(lastActiveRange("not-a-date", now)).toBeNull();
  });

  it("computes self-excluding facet counts over the other active facets", () => {
    const openDaniel = row({ id: "daveth", status: BranchRowStatus.Open });
    const mergedKris = row({
      id: "kerensa",
      owner: "Kerensa Whitlock",
      ownerKey: "github:kerensa",
      status: BranchRowStatus.Merged,
    });
    const groups = branchFilterFacetGroups(
      [openDaniel, mergedKris],
      {
        ...DEFAULT_BRANCH_FILTERS,
        owners: ["github:daveth"],
        statuses: [BranchRowStatus.Open],
      },
      () => undefined,
      PRIORITY_FILTER_VALUES,
      Date.parse("2026-08-05T13:00:00.000Z")
    );
    const ownerGroup = groups.find(
      (group) => group.id === BranchFilterFacet.Owner
    );
    if (!ownerGroup || ownerGroup.kind === "range") {
      throw new Error("Owner facet missing");
    }

    expect(ownerGroup.options).toEqual([
      { id: "github:daveth", label: "Daveth Oakhurst", count: 1 },
      { id: "github:kerensa", label: "Kerensa Whitlock", count: 0 },
    ]);
  });

  it("breaks a tied owner label by id rather than by row order", () => {
    const zoe = row({
      id: "zoe",
      owner: "Sam Rivera",
      ownerKey: "github:zoe",
    });
    const ada = row({ id: "ada", owner: "Sam Rivera", ownerKey: "github:Ada" });
    const groups = branchFilterFacetGroups(
      [zoe, ada],
      DEFAULT_BRANCH_FILTERS,
      () => undefined,
      PRIORITY_FILTER_VALUES,
      Date.parse("2026-08-05T13:00:00.000Z")
    );
    const ownerGroup = groups.find(
      (group) => group.id === BranchFilterFacet.Owner
    );
    if (!ownerGroup || ownerGroup.kind === "range") {
      throw new Error("Owner facet missing");
    }

    expect(ownerGroup.options.map((option) => option.id)).toEqual([
      "github:Ada",
      "github:zoe",
    ]);
  });

  it("uses the same captured clock for selected rows and Last-active facet counts", () => {
    const now = Date.parse("2026-08-05T13:00:00.000Z");
    const withinHour = row({
      id: "within-hour",
      lastActivityAt: "2026-08-05T12:30:00.000Z",
    });
    const oneToSixHours = row({
      id: "one-to-six",
      lastActivityAt: "2026-08-05T11:59:59.999Z",
    });
    const filters = {
      ...DEFAULT_BRANCH_FILTERS,
      lastActiveRanges: [BranchLastActiveRange.WithinLastHour],
    };

    expect(
      filterBranchRows([withinHour, oneToSixHours], filters, {
        approved: true,
        now,
      }).map((item) => item.id)
    ).toEqual(["within-hour"]);

    const activityGroup = branchFilterFacetGroups(
      [withinHour, oneToSixHours],
      filters,
      () => undefined,
      PRIORITY_FILTER_VALUES,
      now
    ).find((group) => group.id === BranchFilterFacet.LastActive);
    if (!activityGroup || activityGroup.kind === "range") {
      throw new Error("Last-active facet missing");
    }
    expect(activityGroup.options).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: BranchLastActiveRange.WithinLastHour,
          count: 1,
        }),
        expect.objectContaining({
          id: BranchLastActiveRange.OneToSixHours,
          count: 1,
        }),
      ])
    );
  });

  it("uses compact repository labels only when they are unambiguous", () => {
    const labels = repositoryDisplayLabels([
      row({ id: "one", repo: "acme/web" }),
      row({ id: "two", repo: "closedloop/web" }),
      row({ id: "three", repo: "closedloop/api" }),
    ]);

    expect(labels.get("acme/web")).toBe("acme/web");
    expect(labels.get("closedloop/web")).toBe("closedloop/web");
    expect(labels.get("closedloop/api")).toBe("api");
  });

  it("wires every approved facet and preserves zero-count universe options", () => {
    const onChange = vi.fn();
    const rows = [
      row({
        id: "full",
        ownerKey: undefined,
        collaborators: [
          { key: "github:kerensa", name: "Kerensa Whitlock" },
          { key: "github:kerensa", name: "Kerensa Whitlock" },
        ],
        tags: [{ id: "tag-ui", name: "UI", color: "blue" }],
        hasPullRequest: true,
        prNumber: null,
        lastActivityAt: "not-a-date",
        repo: "standalone",
      }),
      row({
        id: "sparse",
        owner: "Alex",
        ownerKey: undefined,
        collaborators: undefined,
        tags: undefined,
        hasPullRequest: false,
        prNumber: null,
      }),
    ];
    const filters = {
      ...DEFAULT_BRANCH_FILTERS,
      owners: ["Daveth Oakhurst"],
      statuses: [BranchRowStatus.Open],
    };
    const groups = branchFilterFacetGroups(
      rows,
      filters,
      onChange,
      PRIORITY_FILTER_VALUES
    );

    const toggleCases = [
      [BranchFilterFacet.Name, "names"],
      [BranchFilterFacet.Owner, "owners"],
      [BranchFilterFacet.Status, "statuses"],
      [BranchFilterFacet.PullRequest, "pullRequests"],
      [BranchFilterFacet.LastActive, "lastActiveRanges"],
      [BranchFilterFacet.Repository, "repos"],
      [BranchFilterFacet.Tags, "tags"],
      [BranchFilterFacet.Priority, "priorities"],
    ] as const;
    for (const [facet, key] of toggleCases) {
      const group = groups.find((candidate) => candidate.id === facet);
      expect(group?.kind).not.toBe("range");
      if (!group || group.kind === "range") {
        throw new Error(`Missing toggle group: ${facet}`);
      }
      const value = group.options[0]?.id ?? "missing";
      const current: readonly string[] = filters[key];
      const next = current.includes(value)
        ? current.filter((selected) => selected !== value)
        : [...current, value];
      group.onToggle(value);
      expect(onChange).toHaveBeenLastCalledWith({
        ...filters,
        [key]: next,
      });
    }
    const changes = groups.find(
      (group) => group.id === BranchFilterFacet.Changes
    );
    expect(changes?.kind).toBe("range");
    if (changes?.kind !== "range") {
      throw new Error("Missing Changes range group");
    }
    changes.onChange({ min: 12, max: 3 });
    expect(onChange).toHaveBeenLastCalledWith({
      ...filters,
      locMin: 3,
      locMax: 3,
    });
    expect(onChange).toHaveBeenCalledTimes(groups.length);
    expect(groups.map((group) => group.id)).not.toContain(
      RETIRED_BRANCH_LIST_COLLABORATORS_FILTER
    );
    const tag = groups.find((group) => group.id === BranchFilterFacet.Tags);
    const repository = groups.find(
      (group) => group.id === BranchFilterFacet.Repository
    );
    expect(tag?.kind === "range" ? [] : tag?.options).toEqual([
      { id: "tag-ui", label: "UI", count: 1 },
    ]);
    expect(repository?.kind === "range" ? [] : repository?.options).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "standalone", label: "standalone" }),
      ])
    );
  });

  it("wires producer-owned server facets and legacy session counts", () => {
    const onChange = vi.fn();
    const facets = serverFacets();
    const serverGroups = branchServerFacetGroups(
      facets,
      DEFAULT_BRANCH_FILTERS,
      onChange,
      PRIORITY_FILTER_VALUES
    );
    const serverToggleCases = [
      [BranchFilterFacet.Name, "names"],
      [BranchFilterFacet.Owner, "owners"],
      [BranchFilterFacet.Status, "statuses"],
      [BranchFilterFacet.PullRequest, "pullRequests"],
      [BranchFilterFacet.LastActive, "lastActiveRanges"],
      [BranchFilterFacet.Repository, "repos"],
      [BranchFilterFacet.Tags, "tags"],
      [BranchFilterFacet.Priority, "priorities"],
    ] as const;
    for (const [facet, key] of serverToggleCases) {
      const group = serverGroups.find((candidate) => candidate.id === facet);
      expect(group?.kind).not.toBe("range");
      if (!group || group.kind === "range") {
        throw new Error(`Missing server toggle group: ${facet}`);
      }
      group.onToggle("value");
      expect(onChange).toHaveBeenLastCalledWith({
        ...DEFAULT_BRANCH_FILTERS,
        [key]: ["value"],
      });
    }
    const serverChanges = serverGroups.find(
      (group) => group.id === BranchFilterFacet.Changes
    );
    expect(serverChanges?.kind).toBe("range");
    if (serverChanges?.kind !== "range") {
      throw new Error("Missing server Changes range group");
    }
    serverChanges.onChange({ min: -2, max: 5 });
    expect(onChange).toHaveBeenLastCalledWith({
      ...DEFAULT_BRANCH_FILTERS,
      locMin: 0,
      locMax: 5,
    });
    expect(onChange).toHaveBeenCalledTimes(serverGroups.length);

    onChange.mockClear();
    const legacyGroups = legacyBranchFilterFacetGroups(
      [row({ sessionCount: 1 }), row({ id: "none", sessionCount: 0 })],
      DEFAULT_BRANCH_FILTERS,
      onChange
    );
    const legacyToggleCases = [
      ["status", "statuses"],
      ["owner", "owners"],
      ["repo", "repos"],
      ["session", "sessionPresence"],
    ] as const;
    for (const [facet, key] of legacyToggleCases) {
      const group = legacyGroups.find((candidate) => candidate.id === facet);
      expect(group?.kind).not.toBe("range");
      if (!group || group.kind === "range") {
        throw new Error(`Missing legacy toggle group: ${facet}`);
      }
      const value = group.options[0]?.id ?? "missing";
      group.onToggle(value);
      expect(onChange).toHaveBeenLastCalledWith({
        ...DEFAULT_BRANCH_FILTERS,
        [key]: [value],
      });
    }
    const legacyChanges = legacyGroups.find((group) => group.id === "loc");
    expect(legacyChanges?.kind).toBe("range");
    if (legacyChanges?.kind !== "range") {
      throw new Error("Missing legacy Changes range group");
    }
    legacyChanges.onChange({ min: 1, max: 2 });
    expect(onChange).toHaveBeenLastCalledWith({
      ...DEFAULT_BRANCH_FILTERS,
      locMin: 1,
      locMax: 2,
    });
    expect(onChange).toHaveBeenCalledTimes(legacyGroups.length);
  });

  it("sorts pull requests by repository then numeric PR number", () => {
    const rows = [
      row({ id: "ten", prRepo: "acme/web", prNumber: 10 }),
      row({ id: "two", prRepo: "acme/web", prNumber: 2 }),
      row({ id: "other", prRepo: "acme/api", prNumber: 9 }),
    ];

    expect(
      sortBranchRows(rows, BranchSortKey.PullRequest, BranchSortDir.Asc).map(
        (item) => item.id
      )
    ).toEqual(["other", "two", "ten"]);
  });
});

function serverFacets(): BranchListFacets {
  const facet = {
    availability: BranchListFacetAvailability.Complete,
    options: [{ id: "value", label: "Value", count: 1 }],
  };
  return {
    names: facet,
    owners: facet,
    collaborators: facet,
    statuses: facet,
    pullRequests: facet,
    lastActiveRanges: facet,
    repositories: facet,
    tags: facet,
  };
}
