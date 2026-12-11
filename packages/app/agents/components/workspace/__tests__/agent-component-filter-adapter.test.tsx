import {
  type AgentComponent,
  AgentComponentKind,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { ComponentScope } from "@repo/api/src/types/component-scope";
import {
  type AgentComponentFilters,
  countFacetValues,
  DEFAULT_AGENT_COMPONENT_FILTERS,
  filterAgentComponentRows,
} from "@repo/api/src/utils/agent-component-reduce";
import { describe, expect, it } from "vitest";
import { agentComponentFilterFacetGroups } from "../agent-component-filter-adapter";

function facetGroupsFor(
  rows: AgentComponent[],
  allRows: AgentComponent[],
  filters: AgentComponentFilters,
  harnessCountRows: AgentComponent[],
  honestSourceEnabled: boolean
) {
  return agentComponentFilterFacetGroups(
    countFacetValues(
      rows,
      allRows,
      filters,
      harnessCountRows,
      honestSourceEnabled
    ),
    filters,
    () => {}
  );
}

function makeRow(overrides: Partial<AgentComponent> = {}): AgentComponent {
  return {
    id: "uuid-default",
    slug: overrides.slug ?? "subagent::uuid-default",
    name: "Default Component",
    kind: AgentComponentKind.Subagent,
    sourceType: SourceType.Repo,
    source: "repo-a",
    harness: Harness.Claude,
    invocations: 10,
    sessions: 3,
    locPerDollar: 2.5,
    trend: [],
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-06-01T00:00:00.000Z",
    ...overrides,
  };
}

const ALL_ROWS: AgentComponent[] = [
  makeRow({ id: "1", harness: Harness.Claude }),
  makeRow({ id: "2", harness: Harness.Codex }),
  makeRow({ id: "3", harness: Harness.Both }),
  makeRow({ id: "4", harness: Harness.Claude }),
];

function harnessOptions(
  filteredRows: AgentComponent[],
  filters: AgentComponentFilters
) {
  const harnessCountRows =
    filters.harnesses.length === 0
      ? filteredRows
      : filterAgentComponentRows(
          ALL_ROWS,
          { ...filters, harnesses: [] },
          false
        );
  const groups = facetGroupsFor(
    filteredRows,
    ALL_ROWS,
    filters,
    harnessCountRows,
    false
  );
  const harness = groups.find((g) => g.id === "harness");
  return harness?.options ?? [];
}

describe("agentComponentFilterFacetGroups — harness self-exclusion (whitlockk, FEA-4336)", () => {
  it("keeps the other harness's count non-zero when one harness is checked", () => {
    const filters: AgentComponentFilters = {
      ...DEFAULT_AGENT_COMPONENT_FILTERS,
      harnesses: [Harness.Claude],
    };
    const claudeFacet: Harness[] = [Harness.Claude, Harness.Both];
    const claudeFilteredRows = ALL_ROWS.filter((r) =>
      claudeFacet.includes(r.harness)
    );

    const options = harnessOptions(claudeFilteredRows, filters);

    const claude = options.find((o) => o.id === Harness.Claude);
    const codex = options.find((o) => o.id === Harness.Codex);

    expect(claude?.count).toBe(3);
    expect(codex?.count).toBe(2);
    expect(options.some((o) => o.id === Harness.Both)).toBe(false);
  });

  it("uses the fully-filtered rows for harness counts when no harness is selected", () => {
    const options = harnessOptions(ALL_ROWS, DEFAULT_AGENT_COMPONENT_FILTERS);

    const claude = options.find((o) => o.id === Harness.Claude);
    const codex = options.find((o) => o.id === Harness.Codex);

    expect(claude?.count).toBe(3);
    expect(codex?.count).toBe(2);
  });
});

const SCOPE_USER_ECHO = "skill::python";
const SCOPE_USER_HONEST = ComponentScope.User;

const NO_PROVENANCE_ECHO = "code";

const HONEST_ROWS: AgentComponent[] = [
  makeRow({
    id: "honest-1",
    slug: "skill::python",
    name: "Python Expert Skill",
    source: SCOPE_USER_ECHO,
    honestSource: {
      hasProvenance: true,
      source: SCOPE_USER_HONEST,
      sourceType: SourceType.Local,
    },
  }),
  makeRow({
    id: "honest-2",
    slug: "plugin::code",
    name: NO_PROVENANCE_ECHO,
    sourceType: SourceType.Pack,
    source: NO_PROVENANCE_ECHO,
    honestSource: {
      hasProvenance: false,
      source: null,
      sourceType: SourceType.Local,
    },
  }),
];

function sourceOptionIds(honestSourceEnabled: boolean): string[] {
  const groups = facetGroupsFor(
    HONEST_ROWS,
    HONEST_ROWS,
    DEFAULT_AGENT_COMPONENT_FILTERS,
    HONEST_ROWS,
    honestSourceEnabled
  );
  return (groups.find((g) => g.id === "source")?.options ?? []).map((option) =>
    String(option.id)
  );
}

describe("agentComponentFilterFacetGroups — Source facet honesty (ISS-5009)", () => {
  it("offers the honest value and drops the identity-key echoes when enabled", () => {
    const ids = sourceOptionIds(true);

    expect(ids).toContain(SCOPE_USER_HONEST);
    expect(ids).not.toContain(SCOPE_USER_ECHO);
    expect(ids).not.toContain(NO_PROVENANCE_ECHO);
  });

  it("keeps the rows the honest option covers VISIBLE through the membership predicate", () => {
    const filtered = filterAgentComponentRows(
      HONEST_ROWS,
      { ...DEFAULT_AGENT_COMPONENT_FILTERS, sources: [SCOPE_USER_HONEST] },
      true
    );

    expect(filtered.map((row) => row.id)).toEqual(["honest-1"]);
  });

  it("counts the honest option over exactly the rows it selects", () => {
    const groups = facetGroupsFor(
      HONEST_ROWS,
      HONEST_ROWS,
      DEFAULT_AGENT_COMPONENT_FILTERS,
      HONEST_ROWS,
      true
    );
    const option = groups
      .find((g) => g.id === "source")
      ?.options.find((o) => o.id === SCOPE_USER_HONEST);

    expect(option?.count).toBe(
      filterAgentComponentRows(
        HONEST_ROWS,
        { ...DEFAULT_AGENT_COMPONENT_FILTERS, sources: [SCOPE_USER_HONEST] },
        true
      ).length
    );
  });

  it("offers and matches the legacy echoes when disabled", () => {
    const ids = sourceOptionIds(false);
    expect(ids).toEqual([NO_PROVENANCE_ECHO, SCOPE_USER_ECHO].sort());
    expect(ids).not.toContain(SCOPE_USER_HONEST);

    const filtered = filterAgentComponentRows(HONEST_ROWS, {
      ...DEFAULT_AGENT_COMPONENT_FILTERS,
      sources: [SCOPE_USER_ECHO],
    });
    expect(filtered.map((row) => row.id)).toEqual(["honest-1"]);
  });
});
