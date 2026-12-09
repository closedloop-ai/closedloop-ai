import {
  SESSION_CHANGE_PRESENCE_OPTIONS,
  SESSION_COST_BUCKETS,
  SESSION_PR_ASSOCIATION_OPTIONS,
  SESSION_UNKNOWN_COST_BUCKET_ID,
} from "@repo/api/src/agent-session-filters";
import { SESSION_AUTONOMY_TIER_FILTER_OPTIONS } from "@repo/api/src/session-autonomy-tiers";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, expect, it, vi } from "vitest";
import { createAgentSessionUsageSummaryFixture } from "../../components/sessions/session-list-fixtures";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  hasActiveSessionFacet,
  parseSessionFacetFilterParams,
  type SessionFacetFilters,
  sessionFilterFacetGroups,
  writeSessionFacetFilterParams,
} from "../session-filter-adapter";
import { SESSION_STATUS_FILTER_OPTIONS } from "../session-status-filters";

const usage = createAgentSessionUsageSummaryFixture(
  AgentSessionViewerScope.Self,
  {
    byUser: [
      {
        userId: "u1",
        userName: "Ada Lovelace",
        userEmail: "ada@example.com",
        userAvatarUrl: "https://img/ada.png",
        sessionCount: 3,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCost: 0,
      },
    ],
    byRepository: [
      {
        repositoryFullName: "closedloop-ai/closedloop-ai",
        sessionCount: 7,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCost: 0,
        errorCount: 0,
      },
    ],
    byHarness: [
      {
        harness: "claude",
        sessionCount: 5,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCost: 0,
      },
    ],
    byModel: [
      {
        model: "claude-opus-4",
        sessionCount: 4,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCost: 0,
      },
      {
        model: "claude-haiku-subagent",
        sessionCount: 2,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCost: 0,
      },
    ],
    modelFilterOptions: [
      {
        model: "claude-opus-4",
        sessionCount: 4,
      },
    ],
  }
);

describe("sessionFilterFacetGroups", () => {
  it("returns all facet groups in order", () => {
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn(),
      usage
    );
    expect(groups.map((g) => g.id)).toEqual([
      "status",
      "owner",
      "autonomy",
      "harness",
      "model",
      "cost",
      "repo",
    ]);
    expect(groups.map((g) => g.label)).toEqual([
      "Status",
      "Owner",
      "Autonomy",
      "Harness",
      "Model",
      "Cost",
      "Repository",
    ]);
  });

  it("derives harness and model options from the usage breakdowns", () => {
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn(),
      usage
    );
    expect(groups.find((g) => g.id === "harness")?.options[0]).toMatchObject({
      id: "claude",
      label: "claude",
      count: 5,
    });
    const modelOptions = groups.find((g) => g.id === "model")?.options ?? [];
    expect(modelOptions[0]).toMatchObject({
      id: "claude-opus-4",
      label: "claude-opus-4",
      count: 4,
    });
    expect(modelOptions.map((o) => o.id)).not.toContain(
      "claude-haiku-subagent"
    );
  });

  it("exposes fixed autonomy-tier and cost-bucket options", () => {
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn(),
      usage
    );
    expect(
      groups.find((g) => g.id === "autonomy")?.options.map((o) => o.id)
    ).toEqual(["high", "mixed", "guided", "unknown"]);
    expect(
      groups.find((g) => g.id === "cost")?.options.map((o) => o.id)
    ).toEqual([
      "under_1",
      "from_1_to_10",
      "from_10_to_50",
      "from_50",
      SESSION_UNKNOWN_COST_BUCKET_ID,
    ]);
  });

  it("ISS-4481: toggling the Cost Unknown option threads it through costBuckets", () => {
    const onChange = vi.fn();
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      onChange,
      usage
    );

    groups
      .find((g) => g.id === "cost")
      ?.onToggle(SESSION_UNKNOWN_COST_BUCKET_ID);
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_SESSION_FACET_FILTERS,
      costBuckets: [SESSION_UNKNOWN_COST_BUCKET_ID],
    });
  });

  it("returns empty harness/model options when no usage summary is provided", () => {
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn()
    );
    expect(groups.find((g) => g.id === "harness")?.options).toEqual([]);
    expect(groups.find((g) => g.id === "model")?.options).toEqual([]);
  });

  it("toggles the autonomy and cost facet arrays independently", () => {
    const onChange = vi.fn();
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      onChange,
      usage
    );

    groups.find((g) => g.id === "autonomy")?.onToggle("high");
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_SESSION_FACET_FILTERS,
      autonomyTiers: ["high"],
    });

    groups.find((g) => g.id === "cost")?.onToggle("from_50");
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_SESSION_FACET_FILTERS,
      costBuckets: ["from_50"],
    });
  });

  it("always exposes the Owner facet with options derived from the byUser breakdown", () => {
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn(),
      usage
    );
    const owner = groups.find((g) => g.id === "owner");
    expect(owner?.label).toBe("Owner");
    expect(owner?.options[0]).toMatchObject({
      id: "u1",
      label: "Ada Lovelace",
      count: 3,
      searchText: "Ada Lovelace ada@example.com",
    });
  });

  it("returns empty owner options when no usage summary is provided", () => {
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn()
    );
    expect(groups.find((g) => g.id === "owner")).toBeDefined();
    expect(groups.find((g) => g.id === "owner")?.options).toEqual([]);
  });

  it("toggles the owner facet through the canonical userIds filter", () => {
    const onChange = vi.fn();
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      onChange,
      usage
    );

    groups.find((g) => g.id === "owner")?.onToggle("u1");
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_SESSION_FACET_FILTERS,
      userIds: ["u1"],
    });
  });

  it("omits the Changes and Pull request facets unless the flag opts in", () => {
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn(),
      usage
    );
    expect(groups.find((g) => g.id === "changes")).toBeUndefined();
    expect(groups.find((g) => g.id === "pr")).toBeUndefined();
  });

  it("adds the Changes and Pull request facets before Repository when enabled", () => {
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn(),
      usage,
      { includeChangePrFilters: true }
    );
    expect(groups.map((g) => g.id)).toEqual([
      "status",
      "owner",
      "autonomy",
      "harness",
      "model",
      "cost",
      "changes",
      "pr",
      "repo",
    ]);
    expect(
      groups.find((g) => g.id === "changes")?.options.map((o) => o.id)
    ).toEqual(["has_changes", "no_changes"]);
    expect(groups.find((g) => g.id === "pr")?.options.map((o) => o.id)).toEqual(
      ["has_pr", "no_pr"]
    );
  });

  it("toggles the change-presence and pr-association arrays independently", () => {
    const onChange = vi.fn();
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      onChange,
      usage,
      { includeChangePrFilters: true }
    );

    groups.find((g) => g.id === "changes")?.onToggle("has_changes");
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_SESSION_FACET_FILTERS,
      changePresence: ["has_changes"],
    });

    groups.find((g) => g.id === "pr")?.onToggle("no_pr");
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_SESSION_FACET_FILTERS,
      prAssociation: ["no_pr"],
    });
  });

  it("derives status options from the canonical filter option contract", () => {
    const [status] = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn(),
      usage
    );
    expect(status.options).toEqual(
      SESSION_STATUS_FILTER_OPTIONS.map(({ value, label }) => ({
        id: value,
        label,
      }))
    );
  });

  it("includes the canonical active/inactive/error status filters (ISS-4586)", () => {
    const [status] = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn(),
      usage
    );

    expect(status.options.map((option) => option.id)).toEqual(
      expect.arrayContaining([
        SESSION_STATUS.ACTIVE,
        SESSION_STATUS.INACTIVE,
        SESSION_STATUS.ERROR,
      ])
    );
  });

  it("shortens repository labels to the last path segment", () => {
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn(),
      usage
    );
    const repo = groups.find((g) => g.id === "repo");
    expect(repo?.options[0]).toMatchObject({
      id: "closedloop-ai/closedloop-ai",
      label: "closedloop-ai",
      count: 7,
      searchText: "closedloop-ai/closedloop-ai",
    });
  });

  it("returns empty repo options when no usage summary is provided", () => {
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn()
    );
    expect(groups.find((g) => g.id === "repo")?.options).toEqual([]);
  });

  it("toggles the matching facet array and preserves the others on change", () => {
    const onChange = vi.fn();
    const filters: SessionFacetFilters = {
      ...DEFAULT_SESSION_FACET_FILTERS,
      statuses: [SESSION_STATUS.ACTIVE],
    };
    const groups = sessionFilterFacetGroups(filters, onChange, usage);

    groups
      .find((g) => g.id === "repo")
      ?.onToggle("closedloop-ai/closedloop-ai");
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_SESSION_FACET_FILTERS,
      statuses: [SESSION_STATUS.ACTIVE],
      repositories: ["closedloop-ai/closedloop-ai"],
    });
  });

  it("removes an already-selected status value when toggled again", () => {
    const onChange = vi.fn();
    const filters: SessionFacetFilters = {
      ...DEFAULT_SESSION_FACET_FILTERS,
      statuses: [SESSION_STATUS.ACTIVE, "completed"],
    };
    const groups = sessionFilterFacetGroups(filters, onChange, usage);

    groups.find((g) => g.id === "status")?.onToggle(SESSION_STATUS.ACTIVE);
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_SESSION_FACET_FILTERS,
      statuses: ["completed"],
    });
  });
});

describe("session facet filter URL params", () => {
  it("round-trips every facet through the URL param encoding", () => {
    const filters: SessionFacetFilters = {
      statuses: [SESSION_STATUS.ACTIVE, SESSION_STATUS.INACTIVE],
      userIds: ["019c2a66-37e4-7221-9c3b-e159549f4c93"],
      repositories: ["closedloop-ai/closedloop-ai"],
      harnesses: ["claude-code"],
      models: ["claude-sonnet-5"],
      autonomyTiers: [SESSION_AUTONOMY_TIER_FILTER_OPTIONS[0].value],
      costBuckets: [SESSION_COST_BUCKETS[0].id],
      changePresence: [SESSION_CHANGE_PRESENCE_OPTIONS[0].id],
      prAssociation: [SESSION_PR_ASSOCIATION_OPTIONS[0].id],
      projectIds: ["019f8008-1969-74f9-b056-99c13cca9a07"],
    };
    const params = new URLSearchParams("page=3&userId=u1");

    writeSessionFacetFilterParams(params, filters);
    const reparsed = parseSessionFacetFilterParams(
      new URLSearchParams(params.toString())
    );

    expect(reparsed).toEqual(filters);
    expect(params.get("page")).toBe("3");
    expect(params.get("userId")).toBe("u1");
  });

  it("leaves an unrecognized status selection alone rather than coercing it onto a facet value", () => {
    const parsed = parseSessionFacetFilterParams(
      new URLSearchParams("status=not-a-status")
    );

    expect(parsed.statuses).toEqual(["not-a-status"]);
  });

  it("de-duplicates a repeated status selection from a saved view", () => {
    const parsed = parseSessionFacetFilterParams(
      new URLSearchParams("status=inactive&status=inactive&status=active")
    );

    expect(parsed.statuses).toEqual([
      SESSION_STATUS.INACTIVE,
      SESSION_STATUS.ACTIVE,
    ]);
  });

  it("drops a restored waiting/stale/unknown selection and keeps the rest", () => {
    const parsed = parseSessionFacetFilterParams(
      new URLSearchParams(
        "status=waiting&status=active&status=stale&status=unknown&status=error"
      )
    );

    expect(parsed.statuses).toEqual([
      SESSION_STATUS.ACTIVE,
      SESSION_STATUS.ERROR,
    ]);
  });

  it("keeps a retired `completed` spelling, which was never a facet option", () => {
    const parsed = parseSessionFacetFilterParams(
      new URLSearchParams("status=completed")
    );

    expect(parsed.statuses).toEqual(["completed"]);
  });

  it("keeps an out-of-range Owner selection present, falling back to the raw id", () => {
    const groups = sessionFilterFacetGroups(
      { ...DEFAULT_SESSION_FACET_FILTERS, userIds: ["u-not-in-usage"] },
      vi.fn(),
      usage
    );
    const ownerOption = groups
      .find((g) => g.id === "owner")
      ?.options.find((o) => o.id === "u-not-in-usage");
    expect(ownerOption).toMatchObject({
      id: "u-not-in-usage",
      label: "u-not-in-usage",
    });
  });

  it("shortens an out-of-range Repository selection instead of leaking org/repo", () => {
    const groups = sessionFilterFacetGroups(
      {
        ...DEFAULT_SESSION_FACET_FILTERS,
        repositories: ["acme-org/out-of-range-repo"],
      },
      vi.fn(),
      usage
    );
    const repoOption = groups
      .find((g) => g.id === "repo")
      ?.options.find((o) => o.id === "acme-org/out-of-range-repo");
    expect(repoOption).toMatchObject({
      id: "acme-org/out-of-range-repo",
      label: "out-of-range-repo",
    });
  });

  describe("hasActiveSessionFacet", () => {
    it("is false for the default (all-empty) facet set", () => {
      expect(hasActiveSessionFacet(DEFAULT_SESSION_FACET_FILTERS)).toBe(false);
    });

    it("is true when any single facet has a selection", () => {
      expect(
        hasActiveSessionFacet({
          ...DEFAULT_SESSION_FACET_FILTERS,
          repositories: ["closedloop-ai/closedloop-ai"],
        })
      ).toBe(true);
    });

    it("is true for a Project-only selection", () => {
      expect(
        hasActiveSessionFacet({
          ...DEFAULT_SESSION_FACET_FILTERS,
          projectIds: [PROJECT_ID],
        })
      ).toBe(true);
    });
  });
});

describe("ISS-5355 Project facet", () => {
  it("is absent unless the host surface opts in", () => {
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn(),
      usageWithProjects()
    );

    expect(groups.map((group) => group.id)).not.toContain("project");
  });

  it("appends Project last without reordering the existing facets", () => {
    const withoutProject = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn(),
      usageWithProjects(),
      { includeChangePrFilters: true }
    );

    const withProject = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn(),
      usageWithProjects(),
      { includeChangePrFilters: true, includeProjectFilter: true }
    );

    expect(withProject.map((group) => group.id)).toEqual([
      ...withoutProject.map((group) => group.id),
      "project",
    ]);
    expect(withProject.at(-1)?.label).toBe("Project");
  });

  it("derives options and counts from the usage byProject breakdown", () => {
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn(),
      usageWithProjects(),
      { includeProjectFilter: true }
    );

    expect(projectGroup(groups)?.options).toEqual([
      {
        id: PROJECT_ID,
        label: "ClosedLoop AI",
        count: 9,
        searchText: "ClosedLoop AI",
      },
      {
        id: OTHER_PROJECT_ID,
        label: "Relay Host",
        count: 2,
        searchText: "Relay Host",
      },
    ]);
  });

  it("offers no options when the usage read carries no project breakdown", () => {
    const groups = sessionFilterFacetGroups(
      DEFAULT_SESSION_FACET_FILTERS,
      vi.fn(),
      usage,
      { includeProjectFilter: true }
    );

    expect(projectGroup(groups)?.options).toEqual([]);
  });

  it("keeps an out-of-range Project selection present, falling back to the raw id", () => {
    const groups = sessionFilterFacetGroups(
      {
        ...DEFAULT_SESSION_FACET_FILTERS,
        projectIds: ["project-out-of-range"],
      },
      vi.fn(),
      usageWithProjects(),
      { includeProjectFilter: true }
    );

    expect(
      projectGroup(groups)?.options.find((o) => o.id === "project-out-of-range")
    ).toMatchObject({
      id: "project-out-of-range",
      label: "project-out-of-range",
    });
  });

  it("toggles projectIds and leaves every other facet untouched", () => {
    const onChange = vi.fn();
    const filters: SessionFacetFilters = {
      ...DEFAULT_SESSION_FACET_FILTERS,
      statuses: [SESSION_STATUS.ACTIVE],
    };
    const groups = sessionFilterFacetGroups(
      filters,
      onChange,
      usageWithProjects(),
      {
        includeProjectFilter: true,
      }
    );

    projectGroup(groups)?.onToggle(PROJECT_ID);

    expect(onChange).toHaveBeenCalledWith({
      ...filters,
      projectIds: [PROJECT_ID],
    });
  });

  it("removes an already-selected project when toggled again", () => {
    const onChange = vi.fn();
    const groups = sessionFilterFacetGroups(
      { ...DEFAULT_SESSION_FACET_FILTERS, projectIds: [PROJECT_ID] },
      onChange,
      usageWithProjects(),
      { includeProjectFilter: true }
    );

    projectGroup(groups)?.onToggle(PROJECT_ID);

    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_SESSION_FACET_FILTERS,
      projectIds: [],
    });
  });

  it("reports the current selection so the popover renders it checked", () => {
    const groups = sessionFilterFacetGroups(
      { ...DEFAULT_SESSION_FACET_FILTERS, projectIds: [PROJECT_ID] },
      vi.fn(),
      usageWithProjects(),
      { includeProjectFilter: true }
    );

    expect(projectGroup(groups)?.selectedValues).toEqual([PROJECT_ID]);
  });

  it("renders the server's self-excluding counts unchanged while a project is selected", () => {
    const groups = sessionFilterFacetGroups(
      { ...DEFAULT_SESSION_FACET_FILTERS, projectIds: [PROJECT_ID] },
      vi.fn(),
      usageWithProjects(),
      { includeProjectFilter: true }
    );

    expect(
      projectGroup(groups)?.options.find((o) => o.id === OTHER_PROJECT_ID)
        ?.count
    ).toBe(2);
  });
});

const PROJECT_ID = "019f8008-1969-74f9-b056-99c13cca9a07";
const OTHER_PROJECT_ID = "019f8008-1969-74f9-b056-99c13cca9a08";

function usageWithProjects() {
  return createAgentSessionUsageSummaryFixture(AgentSessionViewerScope.Self, {
    byProject: [
      { projectId: PROJECT_ID, projectName: "ClosedLoop AI", sessionCount: 9 },
      {
        projectId: OTHER_PROJECT_ID,
        projectName: "Relay Host",
        sessionCount: 2,
      },
    ],
  });
}

function projectGroup(groups: ReturnType<typeof sessionFilterFacetGroups>) {
  return groups.find((group) => group.id === "project");
}
