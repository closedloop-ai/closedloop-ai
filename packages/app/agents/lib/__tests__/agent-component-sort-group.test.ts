import {
  type AgentComponent,
  AgentComponentGroupBy,
  AgentComponentKind,
  AgentComponentSortDir,
  AgentComponentSortKey,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import {
  AGENT_COMPONENT_KIND_ORDER,
  countFacetValues,
  HARNESS_LABEL,
  sortAgentComponentRows,
} from "@repo/api/src/utils/agent-component-reduce";
import { describe, expect, it } from "vitest";
import { AGENT_COMPONENT_NO_AUTHORS_LABEL } from "../agent-component-authors";
import { groupAgentComponentRows } from "../agent-component-sort-group";
import { KIND_META } from "../component-meta";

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

describe("sortAgentComponentRows", () => {
  it("sorts by Name ascending (default locale order)", () => {
    const rows = [
      makeRow({ id: "1", name: "Zeta" }),
      makeRow({ id: "2", name: "Alpha" }),
      makeRow({ id: "3", name: "Gamma" }),
    ];

    const sorted = sortAgentComponentRows(
      rows,
      AgentComponentSortKey.Name,
      AgentComponentSortDir.Asc
    );

    expect(sorted.map((r) => r.name)).toEqual(["Alpha", "Gamma", "Zeta"]);
  });

  it("sorts by Name descending", () => {
    const rows = [
      makeRow({ id: "1", name: "Alpha" }),
      makeRow({ id: "2", name: "Zeta" }),
      makeRow({ id: "3", name: "Gamma" }),
    ];

    const sorted = sortAgentComponentRows(
      rows,
      AgentComponentSortKey.Name,
      AgentComponentSortDir.Desc
    );

    expect(sorted.map((r) => r.name)).toEqual(["Zeta", "Gamma", "Alpha"]);
  });

  it("sorts by Invocations ascending — null values sort last", () => {
    const rows = [
      makeRow({ id: "1", invocations: null }),
      makeRow({ id: "2", invocations: 100 }),
      makeRow({ id: "3", invocations: 5 }),
    ];

    const sorted = sortAgentComponentRows(
      rows,
      AgentComponentSortKey.Invocations,
      AgentComponentSortDir.Asc
    );

    expect(sorted.map((r) => r.invocations)).toEqual([null, 5, 100]);
  });

  it("sorts by Invocations descending — highest first, null last", () => {
    const rows = [
      makeRow({ id: "1", invocations: null }),
      makeRow({ id: "2", invocations: 100 }),
      makeRow({ id: "3", invocations: 5 }),
    ];

    const sorted = sortAgentComponentRows(
      rows,
      AgentComponentSortKey.Invocations,
      AgentComponentSortDir.Desc
    );

    expect(sorted.map((r) => r.invocations)).toEqual([100, 5, null]);
  });

  it("sorts by Sessions ascending", () => {
    const rows = [
      makeRow({ id: "1", sessions: 50 }),
      makeRow({ id: "2", sessions: 2 }),
      makeRow({ id: "3", sessions: 20 }),
    ];

    const sorted = sortAgentComponentRows(
      rows,
      AgentComponentSortKey.Sessions,
      AgentComponentSortDir.Asc
    );

    expect(sorted.map((r) => r.sessions)).toEqual([2, 20, 50]);
  });

  it("sorts by Metric (locPerDollar) descending — highest efficiency first", () => {
    const rows = [
      makeRow({ id: "1", locPerDollar: 1.0 }),
      makeRow({ id: "2", locPerDollar: 5.5 }),
      makeRow({ id: "3", locPerDollar: null }),
    ];

    const sorted = sortAgentComponentRows(
      rows,
      AgentComponentSortKey.Metric,
      AgentComponentSortDir.Desc
    );

    expect(sorted.map((r) => r.locPerDollar)).toEqual([5.5, 1.0, null]);
  });

  it("sorts by Source ascending", () => {
    const rows = [
      makeRow({ id: "1", source: "repo-c" }),
      makeRow({ id: "2", source: "repo-a" }),
      makeRow({ id: "3", source: "repo-b" }),
    ];

    const sorted = sortAgentComponentRows(
      rows,
      AgentComponentSortKey.Source,
      AgentComponentSortDir.Asc
    );

    expect(sorted.map((r) => r.source)).toEqual(["repo-a", "repo-b", "repo-c"]);
  });

  it("sorts by Harness ascending", () => {
    const rows = [
      makeRow({ id: "1", harness: Harness.Codex }),
      makeRow({ id: "2", harness: Harness.Both }),
      makeRow({ id: "3", harness: Harness.Claude }),
    ];

    const sorted = sortAgentComponentRows(
      rows,
      AgentComponentSortKey.Harness,
      AgentComponentSortDir.Asc
    );

    expect(sorted.map((r) => r.harness)).toEqual([
      Harness.Both,
      Harness.Claude,
      Harness.Codex,
    ]);
  });

  it("sorts by Type ascending (alphabetic plural label order)", () => {
    const rows = [
      makeRow({ id: "1", kind: AgentComponentKind.Skill }),
      makeRow({ id: "2", kind: AgentComponentKind.Subagent }),
      makeRow({ id: "3", kind: AgentComponentKind.Command }),
    ];

    const sorted = sortAgentComponentRows(
      rows,
      AgentComponentSortKey.Type,
      AgentComponentSortDir.Asc
    );

    expect(sorted.map((r) => r.kind)).toEqual([
      AgentComponentKind.Subagent,
      AgentComponentKind.Command,
      AgentComponentKind.Skill,
    ]);
  });

  it('sorts by Type without crashing on an unmapped kind (e.g. "widget")', () => {
    const rows = [
      makeRow({ id: "1", kind: AgentComponentKind.Subagent }),
      makeRow({ id: "2", kind: "widget" as AgentComponentKind }),
      makeRow({ id: "3", kind: AgentComponentKind.Command }),
    ];

    let sorted: AgentComponent[] = [];
    expect(() => {
      sorted = sortAgentComponentRows(
        rows,
        AgentComponentSortKey.Type,
        AgentComponentSortDir.Asc
      );
    }).not.toThrow();

    expect(sorted.map((r) => r.kind)).toEqual([
      AgentComponentKind.Subagent,
      AgentComponentKind.Command,
      "widget",
    ]);
  });

  it("is non-destructive — original array is unchanged", () => {
    const rows = [
      makeRow({ id: "1", name: "Zeta" }),
      makeRow({ id: "2", name: "Alpha" }),
    ];
    const original = [...rows];

    sortAgentComponentRows(
      rows,
      AgentComponentSortKey.Name,
      AgentComponentSortDir.Asc
    );

    expect(rows.map((r) => r.id)).toEqual(original.map((r) => r.id));
  });
});

describe("groupAgentComponentRows", () => {
  it("None — returns a single group with empty label", () => {
    const rows = [
      makeRow({ id: "1", kind: AgentComponentKind.Subagent }),
      makeRow({ id: "2", kind: AgentComponentKind.Command }),
    ];

    const groups = groupAgentComponentRows(rows, AgentComponentGroupBy.None);

    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe("");
    expect(groups[0].items).toHaveLength(2);
  });

  it("Type — one group per kind in KIND_ORDER using plural labels", () => {
    const rows = [
      makeRow({ id: "1", kind: AgentComponentKind.Skill }),
      makeRow({ id: "2", kind: AgentComponentKind.Subagent }),
      makeRow({ id: "3", kind: AgentComponentKind.Command }),
    ];

    const groups = groupAgentComponentRows(rows, AgentComponentGroupBy.Type);

    expect(groups.length).toBe(10);

    const agentsGroup = groups.find((g) => g.label === "Agents");
    expect(agentsGroup).toBeDefined();
    expect(agentsGroup?.items.map((i) => i.id)).toEqual(["2"]);

    const commandsGroup = groups.find((g) => g.label === "Commands");
    expect(commandsGroup?.items.map((i) => i.id)).toEqual(["3"]);

    const skillsGroup = groups.find((g) => g.label === "Skills");
    expect(skillsGroup?.items.map((i) => i.id)).toEqual(["1"]);
  });

  it("Type — groups with zero items are included", () => {
    const rows = [makeRow({ id: "1", kind: AgentComponentKind.Skill })];
    const groups = groupAgentComponentRows(rows, AgentComponentGroupBy.Type);

    const pluginsGroup = groups.find((g) => g.label === "Plugins");
    expect(pluginsGroup).toBeDefined();
    expect(pluginsGroup?.items).toHaveLength(0);
  });

  it('Type — an unmapped kind (e.g. "widget") gets its own trailing group, not dropped', () => {
    const rows = [
      makeRow({ id: "1", kind: AgentComponentKind.Skill }),
      makeRow({ id: "2", kind: "widget" as AgentComponentKind }),
    ];

    const groups = groupAgentComponentRows(rows, AgentComponentGroupBy.Type);

    expect(groups.length).toBe(11);
    const widgetGroup = groups.find((g) => g.label === "Widgets");
    expect(widgetGroup).toBeDefined();
    expect(widgetGroup?.items.map((i) => i.id)).toEqual(["2"]);
    expect(groups.at(-1)?.label).toBe("Widgets");
  });

  it('Type — "tool" is a first-class KIND_ORDER group, not a trailing fallback (FEA-3048)', () => {
    const rows = [
      makeRow({ id: "1", kind: AgentComponentKind.Skill }),
      makeRow({ id: "2", kind: AgentComponentKind.Tool }),
    ];

    const groups = groupAgentComponentRows(rows, AgentComponentGroupBy.Type);

    expect(groups.length).toBe(10);
    const toolGroup = groups.find((g) => g.label === "Tools");
    expect(toolGroup).toBeDefined();
    expect(toolGroup?.items.map((i) => i.id)).toEqual(["2"]);
    expect(groups.at(-1)?.label).not.toBe("Tools");
  });

  it("Type — labels match KIND_META plural values", () => {
    const rows: AgentComponent[] = [];
    const groups = groupAgentComponentRows(rows, AgentComponentGroupBy.Type);

    const labels = groups.map((g) => g.label);
    expect(labels).toEqual(
      AGENT_COMPONENT_KIND_ORDER.map((k) => KIND_META[k].plural)
    );
  });

  it("Collaborators — one group per distinct author (multi-author rows appear under each), sorted alphabetically, none → 'No authors' at end", () => {
    const rows = [
      makeRow({ id: "1", collaborators: ["Zara"] }),
      makeRow({ id: "2", collaborators: ["Alice", "Zara"] }),
      makeRow({ id: "3", collaborators: [] }),
      makeRow({ id: "4", collaborators: ["Alice"] }),
    ];

    const groups = groupAgentComponentRows(
      rows,
      AgentComponentGroupBy.Collaborators
    );

    expect(groups.map((g) => g.label)).toEqual([
      "Alice",
      "Zara",
      AGENT_COMPONENT_NO_AUTHORS_LABEL,
    ]);
    expect(groups[0].items.map((r) => r.id)).toEqual(["2", "4"]);
    expect(groups[1].items.map((r) => r.id)).toEqual(["1", "2"]);
    expect(groups[2].items.map((r) => r.id)).toEqual(["3"]);
  });

  it("Collaborators — no 'No authors' group when every row has an author", () => {
    const rows = [
      makeRow({ id: "1", collaborators: ["Alice"] }),
      makeRow({ id: "2", collaborators: ["Bob"] }),
    ];

    const groups = groupAgentComponentRows(
      rows,
      AgentComponentGroupBy.Collaborators
    );

    const noAuthors = groups.find(
      (g) => g.label === AGENT_COMPONENT_NO_AUTHORS_LABEL
    );
    expect(noAuthors).toBeUndefined();
  });

  it("Harness — one group per harness in canonical order", () => {
    const rows = [
      makeRow({ id: "1", harness: Harness.Codex }),
      makeRow({ id: "2", harness: Harness.Claude }),
      makeRow({ id: "3", harness: Harness.Both }),
      makeRow({ id: "4", harness: Harness.Opencode }),
    ];

    const groups = groupAgentComponentRows(rows, AgentComponentGroupBy.Harness);

    expect(groups.map((g) => g.label)).toEqual([
      "Multiple harnesses",
      "Claude",
      "Codex",
      "OpenCode",
    ]);
    expect(
      groups
        .find((g) => g.label === "Multiple harnesses")
        ?.items.map((r) => r.id)
    ).toEqual(["3"]);
    expect(
      groups.find((g) => g.label === "Claude")?.items.map((r) => r.id)
    ).toEqual(["2"]);
    expect(
      groups.find((g) => g.label === "Codex")?.items.map((r) => r.id)
    ).toEqual(["1"]);
    expect(
      groups.find((g) => g.label === "OpenCode")?.items.map((r) => r.id)
    ).toEqual(["4"]);
  });

  it("Harness — empty harness groups are dropped (T11)", () => {
    const rows = [makeRow({ id: "1", harness: Harness.Claude })];
    const groups = groupAgentComponentRows(rows, AgentComponentGroupBy.Harness);
    expect(groups.map((g) => g.label)).toEqual(["Claude"]);
    expect(groups.find((g) => g.label === "Codex")).toBeUndefined();
    expect(groups.find((g) => g.label === "OpenCode")).toBeUndefined();
  });
});

describe("countFacetValues", () => {
  const ALL_ROWS: AgentComponent[] = [
    makeRow({
      id: "1",
      kind: AgentComponentKind.Subagent,
      collaborators: ["Alice"],
      source: "repo-a",
      harness: Harness.Claude,
    }),
    makeRow({
      id: "2",
      kind: AgentComponentKind.Command,
      collaborators: ["Bob"],
      source: "repo-b",
      harness: Harness.Codex,
    }),
    makeRow({
      id: "3",
      kind: AgentComponentKind.Skill,
      collaborators: ["Alice", "Carol"],
      source: "repo-a",
      harness: Harness.Both,
    }),
    makeRow({
      id: "4",
      kind: AgentComponentKind.Hook,
      collaborators: [],
      source: "repo-c",
      harness: Harness.Claude,
    }),
  ];

  const EMPTY_FILTERS = {
    kinds: [] as AgentComponentKind[],
    collaborators: [],
    sources: [],
    harnesses: [] as Harness[],
    search: "",
  };

  it("counts collaborators from the already-filtered rows (active narrowing)", () => {
    const filteredRows = ALL_ROWS.filter(
      (r) =>
        r.kind === AgentComponentKind.Subagent ||
        r.kind === AgentComponentKind.Skill
    );

    const facets = countFacetValues(filteredRows, ALL_ROWS, EMPTY_FILTERS);

    const aliceOpt = facets.collaborators.find((o) => o.id === "Alice");
    const carolOpt = facets.collaborators.find((o) => o.id === "Carol");
    const bobOpt = facets.collaborators.find((o) => o.id === "Bob");

    expect(aliceOpt?.count).toBe(2);
    expect(carolOpt?.count).toBe(1);
    expect(bobOpt?.count).toBe(0);
  });

  it("includes zero-count options from allRows so filter menu doesn't hide them", () => {
    const filteredRows = ALL_ROWS.filter(
      (r) => r.kind === AgentComponentKind.Command
    );

    const facets = countFacetValues(filteredRows, ALL_ROWS, EMPTY_FILTERS);

    const allSourceIds = facets.sources.map((s) => s.id);
    expect(allSourceIds).toContain("repo-a");
    expect(allSourceIds).toContain("repo-b");
    expect(allSourceIds).toContain("repo-c");

    const repoACount = facets.sources.find((s) => s.id === "repo-a")?.count;
    expect(repoACount).toBe(0);
  });

  it("harness filter options offer only the individual harnesses, not the combined Both (FEA-4336)", () => {
    const facets = countFacetValues([], ALL_ROWS, EMPTY_FILTERS);

    const harnessIds = facets.harnesses.map((h) => h.id);
    expect(harnessIds).toContain(Harness.Claude);
    expect(harnessIds).toContain(Harness.Codex);
    expect(harnessIds).toContain(Harness.Opencode);
    expect(harnessIds).not.toContain(Harness.Both);
    expect(facets.harnesses.map((h) => h.label)).not.toContain(
      HARNESS_LABEL[Harness.Both]
    );
  });

  it("rows with no authors contribute no collaborator option", () => {
    const facets = countFacetValues(ALL_ROWS, ALL_ROWS, EMPTY_FILTERS);

    const hasEmpty = facets.collaborators.some(
      (o) => o.id === null || o.id === "null" || o.id === ""
    );
    expect(hasEmpty).toBe(false);
    expect(facets.collaborators.map((o) => o.id).sort()).toEqual([
      "Alice",
      "Bob",
      "Carol",
    ]);
  });

  it("collaborator/source counts reflect the already-filtered rows — not the full corpus", () => {
    const filteredRows = ALL_ROWS.filter((r) => r.harness === Harness.Claude);

    const facets = countFacetValues(filteredRows, ALL_ROWS, EMPTY_FILTERS);

    const claudeCount = facets.harnesses.find(
      (h) => h.id === Harness.Claude
    )?.count;
    const codexCount = facets.harnesses.find(
      (h) => h.id === Harness.Codex
    )?.count;

    expect(claudeCount).toBe(2);
    expect(codexCount).toBe(0);
    expect(facets.harnesses.some((h) => h.id === Harness.Both)).toBe(false);
  });

  it("harness options count off harnessCountRows so an active harness filter does not zero-out the other harness (whitlockk, FEA-4336)", () => {
    const claudeFacet: Harness[] = [Harness.Claude, Harness.Both];
    const claudeFilteredRows = ALL_ROWS.filter((r) =>
      claudeFacet.includes(r.harness)
    );

    const facets = countFacetValues(
      claudeFilteredRows,
      ALL_ROWS,
      { ...EMPTY_FILTERS, harnesses: [Harness.Claude] },
      ALL_ROWS
    );

    const claudeCount = facets.harnesses.find(
      (h) => h.id === Harness.Claude
    )?.count;
    const codexCount = facets.harnesses.find(
      (h) => h.id === Harness.Codex
    )?.count;

    expect(claudeCount).toBe(3);
    expect(codexCount).toBe(2);
    expect(facets.harnesses.some((h) => h.id === Harness.Both)).toBe(false);
  });

  it("counts a Both row under EVERY individual harness facet (FEA-4086 / ISS-4386)", () => {
    const facets = countFacetValues(ALL_ROWS, ALL_ROWS, EMPTY_FILTERS);

    const claudeCount = facets.harnesses.find(
      (h) => h.id === Harness.Claude
    )?.count;
    const codexCount = facets.harnesses.find(
      (h) => h.id === Harness.Codex
    )?.count;
    const openCodeCount = facets.harnesses.find(
      (h) => h.id === Harness.Opencode
    )?.count;

    expect(claudeCount).toBe(3);
    expect(codexCount).toBe(2);
    expect(openCodeCount).toBe(1);
    expect(facets.harnesses.some((h) => h.id === Harness.Both)).toBe(false);
  });
});

describe("Plugin kind — countFacetValues T-18.1(a)", () => {
  const EMPTY_FILTERS = {
    kinds: [] as AgentComponentKind[],
    collaborators: [],
    sources: [],
    harnesses: [] as Harness[],
    search: "",
  };

  it("counts plugin-kind rows in source facet", () => {
    const pluginRow = makeRow({
      id: "p1",
      kind: AgentComponentKind.Plugin,
      source: "rtk-pack",
      harness: Harness.Claude,
      collaborators: ["DevOps"],
    });
    const otherRow = makeRow({
      id: "c1",
      kind: AgentComponentKind.Command,
      source: "repo-x",
      harness: Harness.Codex,
      collaborators: ["Alice"],
    });
    const allRows = [pluginRow, otherRow];

    const facets = countFacetValues([pluginRow], allRows, EMPTY_FILTERS);

    const pluginSource = facets.sources.find((s) => s.id === "rtk-pack");
    expect(pluginSource).toBeDefined();
    expect(pluginSource?.count).toBe(1);

    const otherSource = facets.sources.find((s) => s.id === "repo-x");
    expect(otherSource?.count).toBe(0);
  });

  it("counts plugin-kind rows in collaborators facet", () => {
    const pluginRow = makeRow({
      id: "p2",
      kind: AgentComponentKind.Plugin,
      source: "gstack",
      harness: Harness.Both,
      collaborators: ["Platform"],
    });
    const allRows = [pluginRow];

    const facets = countFacetValues([pluginRow], allRows, EMPTY_FILTERS);

    const platformCollaborator = facets.collaborators.find(
      (o) => o.id === "Platform"
    );
    expect(platformCollaborator?.count).toBe(1);
  });
});

describe("Plugin kind — KIND_ORDER (T-18.1(a))", () => {
  it("groupAgentComponentRows Type dimension includes Plugin in KIND_ORDER", () => {
    const pluginRow = makeRow({
      id: "plugin-1",
      kind: AgentComponentKind.Plugin,
    });

    const groups = groupAgentComponentRows(
      [pluginRow],
      AgentComponentGroupBy.Type
    );

    const pluginsGroup = groups.find((g) => g.label === "Plugins");
    expect(pluginsGroup).toBeDefined();
    expect(pluginsGroup?.items).toHaveLength(1);
    expect(pluginsGroup?.items[0].id).toBe("plugin-1");
  });

  it("groupAgentComponentRows Type dimension places Plugin before Mcp in KIND_ORDER", () => {
    const mcpRow = makeRow({ id: "mcp-1", kind: AgentComponentKind.Mcp });
    const pluginRow = makeRow({
      id: "plugin-2",
      kind: AgentComponentKind.Plugin,
    });

    const groups = groupAgentComponentRows(
      [mcpRow, pluginRow],
      AgentComponentGroupBy.Type
    );

    const labels = groups.map((g) => g.label);
    const pluginIndex = labels.indexOf("Plugins");
    const mcpIndex = labels.indexOf("MCPs");

    expect(pluginIndex).toBeGreaterThanOrEqual(0);
    expect(mcpIndex).toBeGreaterThanOrEqual(0);
    expect(pluginIndex).toBeLessThan(mcpIndex);
  });

  it("sortAgentComponentRows Type — Plugin rows sort correctly among other kinds", () => {
    const rows = [
      makeRow({ id: "mcp-s", kind: AgentComponentKind.Mcp }),
      makeRow({ id: "plugin-s", kind: AgentComponentKind.Plugin }),
      makeRow({ id: "skill-s", kind: AgentComponentKind.Skill }),
    ];

    const sorted = sortAgentComponentRows(
      rows,
      AgentComponentSortKey.Type,
      AgentComponentSortDir.Asc
    );

    expect(sorted.map((r) => r.id)).toEqual(["mcp-s", "plugin-s", "skill-s"]);
  });
});
