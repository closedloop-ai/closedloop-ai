import {
  type AgentComponent,
  AgentComponentKind,
} from "@repo/api/src/types/agent-component";
import {
  computeSummaryAggregate,
  computeSummaryAggregatePair,
  invocationsDerivation,
  isInvocationsComparable,
  type SummaryAggregate,
  sumDedupedInvocations,
} from "@repo/api/src/utils/agent-component-summary-aggregate";
import { describe, expect, it } from "vitest";
import { makeComponent } from "../../components/workspace/agent-component-fixtures";

const REVIEW_PACK_ID = "pr-review-toolkit";

const PLUGIN_ROW = makeComponent({
  id: "uuid-plugin-1",
  slug: "plugin::pr-review-toolkit",
  name: "pr-review-toolkit",
  kind: AgentComponentKind.Plugin,
  invocations: 500,
  sessions: 40,
  packIds: [REVIEW_PACK_ID],
});

const CHILD_SKILL_ROW = makeComponent({
  id: "uuid-skill-cr",
  slug: "skill::code-review",
  name: "code-review",
  kind: AgentComponentKind.Skill,
  invocations: 300,
  sessions: 25,
  packIds: [REVIEW_PACK_ID],
});

const CHILD_COMMAND_ROW = makeComponent({
  id: "uuid-cmd-cr",
  slug: "command::commit",
  name: "commit",
  kind: AgentComponentKind.Command,
  invocations: 200,
  sessions: 15,
  packIds: [REVIEW_PACK_ID],
});

const STANDALONE_SUBAGENT_ROW = makeComponent({
  id: "uuid-sub-standalone",
  slug: "subagent::orchestrator",
  name: "orchestrator",
  kind: AgentComponentKind.Subagent,
  invocations: 70,
  sessions: 6,
});

const ALL_TAB_ROWS: readonly AgentComponent[] = [
  PLUGIN_ROW,
  CHILD_SKILL_ROW,
  CHILD_COMMAND_ROW,
];

const PLUGINS_TAB_ROWS: readonly AgentComponent[] = [PLUGIN_ROW];

const LEGACY_SKEW_ROWS: readonly AgentComponent[] = [
  makeComponent({
    id: "uuid-plugin-skew",
    slug: "plugin::skew",
    kind: AgentComponentKind.Plugin,
    invocations: 500,
  }),
  makeComponent({
    id: "uuid-skill-skew",
    slug: "skill::skew-child",
    kind: AgentComponentKind.Skill,
    invocations: 300,
  }),
];

const dedupedTotal = (rows: readonly AgentComponent[]): number =>
  sumDedupedInvocations(rows).invocations;

describe("sumDedupedInvocations", () => {
  it("counts a plugin's invocations once when its child rows are in the same population", () => {
    expect(dedupedTotal(ALL_TAB_ROWS)).toBe(500);
  });

  it("still counts plugin rollups when no child-kind row represents them", () => {
    expect(dedupedTotal(PLUGINS_TAB_ROWS)).toBe(500);
  });

  it("never drops a non-plugin row's invocations", () => {
    expect(dedupedTotal([...ALL_TAB_ROWS, STANDALONE_SUBAGENT_ROW])).toBe(570);
  });

  it("keeps a plugin's rollup when an UNRELATED child-kind row is the only child present", () => {
    expect(dedupedTotal([PLUGIN_ROW, STANDALONE_SUBAGENT_ROW])).toBe(570);
  });

  it("keeps a plugin's rollup when the only child rows belong to another pack", () => {
    const otherPackSkill = makeComponent({
      id: "uuid-skill-other",
      slug: "skill::docs",
      kind: AgentComponentKind.Skill,
      invocations: 70,
      packIds: ["docs-toolkit"],
    });
    expect(dedupedTotal([PLUGIN_ROW, otherPackSkill])).toBe(570);
  });

  it("drops only the plugin whose own children are present, not every plugin", () => {
    const otherPlugin = makeComponent({
      id: "uuid-plugin-2",
      slug: "plugin::docs-toolkit",
      kind: AgentComponentKind.Plugin,
      invocations: 90,
      packIds: ["docs-toolkit"],
    });
    expect(dedupedTotal([...ALL_TAB_ROWS, otherPlugin])).toBe(590);
  });

  it("drops a legacy plugin's rollup but reports the total inexact", () => {
    const legacyPlugin = makeComponent({
      id: "uuid-plugin-legacy",
      slug: "plugin::legacy",
      kind: AgentComponentKind.Plugin,
      invocations: 500,
    });
    const legacyChild = makeComponent({
      id: "uuid-skill-legacy",
      slug: "skill::legacy-child",
      kind: AgentComponentKind.Skill,
      invocations: 300,
    });

    const result = sumDedupedInvocations([legacyPlugin, legacyChild]);

    expect(result.invocations).toBe(300);
    expect(result.exact).toBe(false);
  });

  it("reports an exact total for a legacy rollup with no child-kind row at all", () => {
    const legacyPlugin = makeComponent({
      id: "uuid-plugin-legacy",
      slug: "plugin::legacy",
      kind: AgentComponentKind.Plugin,
      invocations: 500,
    });

    const result = sumDedupedInvocations([legacyPlugin]);

    expect(result.invocations).toBe(500);
    expect(result.exact).toBe(true);
  });

  it("stays exact for a whole population of legacy plugin rows", () => {
    const legacyPlugins = [500, 300, 200].map((invocations, index) =>
      makeComponent({
        id: `uuid-plugin-legacy-${index}`,
        slug: `plugin::legacy-${index}`,
        kind: AgentComponentKind.Plugin,
        invocations,
      })
    );

    const result = sumDedupedInvocations(legacyPlugins);

    expect(result.invocations).toBe(1000);
    expect(result.exact).toBe(true);
  });

  it("stays exact when the unknown-parentage plugin contributed nothing", () => {
    const emptyLegacyPlugin = makeComponent({
      id: "uuid-plugin-legacy-empty",
      slug: "plugin::legacy-empty",
      kind: AgentComponentKind.Plugin,
      invocations: null,
    });

    const result = sumDedupedInvocations([emptyLegacyPlugin, CHILD_SKILL_ROW]);

    expect(result.invocations).toBe(300);
    expect(result.exact).toBe(true);
  });

  it("counts a legacy plugin exactly when every child row contributed zero", () => {
    const legacyPlugin = makeComponent({
      id: "uuid-plugin-legacy",
      slug: "plugin::legacy",
      kind: AgentComponentKind.Plugin,
      invocations: 500,
    });
    const idleChild = makeComponent({
      id: "uuid-skill-idle",
      slug: "skill::idle",
      kind: AgentComponentKind.Skill,
      invocations: 0,
    });

    const result = sumDedupedInvocations([legacyPlugin, idleChild]);

    expect(result.invocations).toBe(500);
    expect(result.exact).toBe(true);
  });

  it("reports an exact total when every plugin carries packIds", () => {
    const result = sumDedupedInvocations(ALL_TAB_ROWS);

    expect(result.invocations).toBe(500);
    expect(result.exact).toBe(true);
  });

  it("stays exact when a packIds-carrying plugin is counted because no child matched", () => {
    const otherPackSkill = makeComponent({
      id: "uuid-skill-other",
      slug: "skill::other-pack",
      kind: AgentComponentKind.Skill,
      invocations: 70,
      packIds: ["pack-other"],
    });

    const result = sumDedupedInvocations([PLUGIN_ROW, otherPackSkill]);

    expect(result.invocations).toBe(570);
    expect(result.exact).toBe(true);
  });

  it("treats a null invocation count as zero rather than NaN", () => {
    const unmeasured = makeComponent({
      id: "uuid-hook-1",
      slug: "hook::pre-commit",
      kind: AgentComponentKind.Hook,
      invocations: null,
    });
    expect(dedupedTotal([CHILD_SKILL_ROW, unmeasured])).toBe(300);
  });
});

describe("computeSummaryAggregate", () => {
  it("keeps the pre-ISS-5534 flat sum when the dedupe gate is off (default)", () => {
    expect(computeSummaryAggregate(ALL_TAB_ROWS).invocations).toBe(1000);
    expect(computeSummaryAggregate(ALL_TAB_ROWS, false).invocations).toBe(1000);
  });

  it("de-duplicates the plugin rollup when the gate is on", () => {
    expect(computeSummaryAggregate(ALL_TAB_ROWS, true).invocations).toBe(500);
  });

  it("leaves every other aggregate untouched by the gate", () => {
    const off = computeSummaryAggregate(ALL_TAB_ROWS, false);
    const on = computeSummaryAggregate(ALL_TAB_ROWS, true);
    expect(on.components).toBe(off.components);
    expect(on.locPerDollar).toBe(off.locPerDollar);
    expect(on.locPerDollarSampleSize).toBe(off.locPerDollarSampleSize);
    expect(on.collaborators).toBe(off.collaborators);
    expect(on.hasVerifiableLocPerDollar).toBe(off.hasVerifiableLocPerDollar);
  });

  it("counts distinct collaborators across the population", () => {
    const rows = [
      makeComponent({ id: "a", collaborators: ["ann", "bo"] }),
      makeComponent({ id: "b", collaborators: ["bo"] }),
    ];
    expect(computeSummaryAggregate(rows).collaborators).toBe(2);
  });

  it("reports LOC/$ as null with a zero sample when no row carries a ratio", () => {
    const rows = [makeComponent({ id: "a", locPerDollar: null })];
    const aggregate = computeSummaryAggregate(rows);
    expect(aggregate.locPerDollar).toBeNull();
    expect(aggregate.locPerDollarSampleSize).toBe(0);
  });

  it("hides the LOC/$ card for a population with no verifiable kind", () => {
    expect(
      computeSummaryAggregate(PLUGINS_TAB_ROWS).hasVerifiableLocPerDollar
    ).toBe(false);
    expect(
      computeSummaryAggregate([STANDALONE_SUBAGENT_ROW])
        .hasVerifiableLocPerDollar
    ).toBe(true);
  });

  it("treats a null-invocation plugin rollup as zero on a childless population", () => {
    const unmeasuredPlugin = makeComponent({
      id: "uuid-plugin-null",
      slug: "plugin::never-run",
      kind: AgentComponentKind.Plugin,
      invocations: null,
      packIds: ["never-run"],
    });
    expect(
      computeSummaryAggregate([PLUGIN_ROW, unmeasuredPlugin], true).invocations
    ).toBe(500);
  });
});

const PREVIOUS_WINDOW_ROWS: readonly AgentComponent[] = [
  makeComponent({
    id: "uuid-plugin-1-prev",
    slug: "plugin::pr-review-toolkit",
    kind: AgentComponentKind.Plugin,
    invocations: 100,
    packIds: [REVIEW_PACK_ID],
  }),
  makeComponent({
    id: "uuid-skill-cr-prev",
    slug: "skill::code-review",
    kind: AgentComponentKind.Skill,
    invocations: 60,
    packIds: [REVIEW_PACK_ID],
  }),
  makeComponent({
    id: "uuid-cmd-cr-prev",
    slug: "command::commit",
    kind: AgentComponentKind.Command,
    invocations: 40,
    packIds: [REVIEW_PACK_ID],
  }),
];

describe("computeSummaryAggregatePair", () => {
  it("applies the dedupe gate to the PRECEDING window as well as the current", () => {
    const { current, previous } = computeSummaryAggregatePair(
      ALL_TAB_ROWS,
      PREVIOUS_WINDOW_ROWS,
      true
    );
    expect(current.invocations).toBe(500);
    expect(previous?.invocations).toBe(100);
  });

  it("leaves BOTH windows flat when the dedupe gate is off", () => {
    const { current, previous } = computeSummaryAggregatePair(
      ALL_TAB_ROWS,
      PREVIOUS_WINDOW_ROWS,
      false
    );
    expect(current.invocations).toBe(1000);
    expect(previous?.invocations).toBe(200);
  });

  it("reports no preceding aggregate when there is no preceding population", () => {
    const { current, previous } = computeSummaryAggregatePair(
      ALL_TAB_ROWS,
      undefined,
      true
    );
    expect(current.invocations).toBe(500);
    expect(previous).toBeUndefined();
  });

  it("lets the two windows disagree on exactness when only one holds a legacy plugin", () => {
    const { current, previous } = computeSummaryAggregatePair(
      LEGACY_SKEW_ROWS,
      ALL_TAB_ROWS,
      true
    );

    expect(current.invocationsExact).toBe(false);
    expect(previous?.invocationsExact).toBe(true);
  });

  it("keeps both windows exact when neither holds a legacy plugin", () => {
    const { current, previous } = computeSummaryAggregatePair(
      ALL_TAB_ROWS,
      PREVIOUS_WINDOW_ROWS,
      true
    );

    expect(current.invocationsExact).toBe(true);
    expect(previous?.invocationsExact).toBe(true);
  });
});

const PREVIOUS_WINDOW_PLUGIN_ONLY: readonly AgentComponent[] = [
  makeComponent({
    id: "uuid-plugin-1-prev",
    slug: "plugin::pr-review-toolkit",
    kind: AgentComponentKind.Plugin,
    invocations: 100,
    packIds: [REVIEW_PACK_ID],
  }),
];

describe("isInvocationsComparable", () => {
  it("withholds the comparison when the same plugin was dropped in one window and counted in the other", () => {
    const { current, previous } = computeSummaryAggregatePair(
      ALL_TAB_ROWS,
      PREVIOUS_WINDOW_PLUGIN_ONLY,
      true
    );

    expect(current.invocationsExact).toBe(true);
    expect(previous?.invocationsExact).toBe(true);
    expect(isInvocationsComparable(current, previous)).toBe(false);
  });

  it("compares two windows that treated every shared plugin the same way", () => {
    const { current, previous } = computeSummaryAggregatePair(
      ALL_TAB_ROWS,
      PREVIOUS_WINDOW_ROWS,
      true
    );

    expect(isInvocationsComparable(current, previous)).toBe(true);
  });

  it("does not treat a plugin present in only one window as a mismatch", () => {
    const { current, previous } = computeSummaryAggregatePair(
      [...ALL_TAB_ROWS, STANDALONE_SUBAGENT_ROW],
      [CHILD_SKILL_ROW, CHILD_COMMAND_ROW],
      true
    );

    expect(isInvocationsComparable(current, previous)).toBe(true);
  });

  it("withholds the comparison when either window is inexact", () => {
    const { current, previous } = computeSummaryAggregatePair(
      LEGACY_SKEW_ROWS,
      ALL_TAB_ROWS,
      true
    );

    expect(isInvocationsComparable(current, previous)).toBe(false);
    expect(isInvocationsComparable(previous as SummaryAggregate, current)).toBe(
      false
    );
  });

  it("reports comparable when there is no preceding window at all", () => {
    const { current, previous } = computeSummaryAggregatePair(
      ALL_TAB_ROWS,
      undefined,
      true
    );

    expect(isInvocationsComparable(current, previous)).toBe(true);
  });

  it("always compares when the dedupe gate is off", () => {
    const { current, previous } = computeSummaryAggregatePair(
      ALL_TAB_ROWS,
      PREVIOUS_WINDOW_PLUGIN_ONLY,
      false
    );

    expect(isInvocationsComparable(current, previous)).toBe(true);
  });
});

describe("invocationsDerivation", () => {
  it("pairs the deduped reduction with an explainer that names the real trigger", () => {
    const derivation = invocationsDerivation(true);

    expect(derivation.reduce(ALL_TAB_ROWS).invocations).toBe(500);
    expect(derivation.explain(true).how).toContain(
      "any component that could belong to it is in view"
    );
    expect(derivation.explain(true).how).toContain("undercounts");
    expect(derivation.explain(true).how).not.toContain("already represented");
  });

  it("gives the inexact deduped total its own explainer, naming the missing calls", () => {
    const derivation = invocationsDerivation(true);
    const inexact = derivation.explain(false);

    expect(inexact.how).toContain(
      "does not report which components belong to it"
    );
    expect(inexact.how).toContain("missing");
    expect(inexact.how).not.toContain("counted twice");
    expect(inexact.how).not.toBe(derivation.explain(true).how);
    expect(inexact.detail).toContain("missing");
    expect(inexact.detail).not.toBe(derivation.explain(true).detail);
  });

  it("drops a plugin's whole rollup when only ONE of its children is in view", () => {
    expect(dedupedTotal([PLUGIN_ROW, CHILD_SKILL_ROW])).toBe(300);
  });

  it("pairs the flat reduction with an explainer that claims no exclusion", () => {
    const derivation = invocationsDerivation(false);

    expect(derivation.reduce(ALL_TAB_ROWS).invocations).toBe(1000);
    expect(derivation.explain(true).how).not.toContain("exclud");
  });

  it("always reports the flat reduction exact, so the gated-off card never approximates", () => {
    const legacyPlugin = makeComponent({
      id: "uuid-plugin-legacy",
      slug: "plugin::legacy",
      kind: AgentComponentKind.Plugin,
      invocations: 500,
    });
    const legacyChild = makeComponent({
      id: "uuid-skill-legacy",
      slug: "skill::legacy-child",
      kind: AgentComponentKind.Skill,
      invocations: 300,
    });

    expect(sumDedupedInvocations([legacyPlugin, legacyChild]).exact).toBe(
      false
    );
    expect(
      invocationsDerivation(false).reduce([legacyPlugin, legacyChild]).exact
    ).toBe(true);
    expect(
      computeSummaryAggregate([legacyPlugin, legacyChild], false)
        .invocationsExact
    ).toBe(true);
  });

  it("describes the reduction computeSummaryAggregate actually ran", () => {
    for (const dedupe of [true, false]) {
      const reduced = invocationsDerivation(dedupe).reduce(LEGACY_SKEW_ROWS);
      const aggregate = computeSummaryAggregate(LEGACY_SKEW_ROWS, dedupe);

      expect(reduced.invocations).toBe(aggregate.invocations);
      expect(reduced.exact).toBe(aggregate.invocationsExact);
    }
    expect(
      computeSummaryAggregate(LEGACY_SKEW_ROWS, true).invocationsExact
    ).toBe(false);
    expect(
      computeSummaryAggregate(LEGACY_SKEW_ROWS, false).invocationsExact
    ).toBe(true);
  });
});

describe("LOC/$ comes from the producer fold", () => {
  const rows = [
    makeComponent({ id: "a", slug: "subagent::a", locPerDollar: 30 }),
    makeComponent({ id: "b", slug: "subagent::b", locPerDollar: 1300 }),
  ];

  it("reports the fold's figure, not any function of the rows", () => {
    const aggregate = computeSummaryAggregate(rows, false, () => ({
      locPerDollar: 42,
      sampleSize: 2,
    }));

    expect(aggregate.locPerDollar).toBe(42);
    expect(aggregate.locPerDollarSampleSize).toBe(2);
  });

  it("passes the reduction's own filtered population to the fold", () => {
    const seen: string[][] = [];
    computeSummaryAggregate(rows, false, (components) => {
      seen.push(components.map((c) => c.slug));
      return { locPerDollar: 1, sampleSize: components.length };
    });

    expect(seen).toEqual([["subagent::a", "subagent::b"]]);
  });

  it("is unavailable, not zero, when no producer supplied a fold", () => {
    const aggregate = computeSummaryAggregate(rows);

    expect(aggregate.locPerDollar).toBeNull();
    expect(aggregate.locPerDollarSampleSize).toBe(0);
  });

  it("routes each window's own population to that window's fold", () => {
    const previous = [makeComponent({ id: "p", slug: "subagent::p" })];
    const seenByCurrent: string[][] = [];
    const seenByPrevious: string[][] = [];
    const rate = (slugs: string[]) => (slugs.includes("subagent::p") ? 5 : 10);

    const pair = computeSummaryAggregatePair(rows, previous, false, {
      current: (cs) => {
        const slugs = cs.map((c) => c.slug);
        seenByCurrent.push(slugs);
        return { locPerDollar: rate(slugs), sampleSize: cs.length };
      },
      previous: (cs) => {
        const slugs = cs.map((c) => c.slug);
        seenByPrevious.push(slugs);
        return { locPerDollar: rate(slugs), sampleSize: cs.length };
      },
    });

    expect(pair.current?.locPerDollar).toBe(10);
    expect(pair.previous?.locPerDollar).toBe(5);
    expect(seenByCurrent).toEqual([["subagent::a", "subagent::b"]]);
    expect(seenByPrevious).toEqual([["subagent::p"]]);
  });

  it("keeps a null fold result distinct from a zero", () => {
    const aggregate = computeSummaryAggregate(rows, false, () => ({
      locPerDollar: null,
      sampleSize: 0,
    }));

    expect(aggregate.locPerDollar).toBeNull();
    expect(aggregate.locPerDollar).not.toBe(0);
  });
});
