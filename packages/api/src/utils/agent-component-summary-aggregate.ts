import {
  type AgentComponent,
  AgentComponentKind,
  isLocPerDollarVerifiableKind,
  PLUGIN_CHILD_KIND_SET,
} from "../types/agent-component.ts";

export type SummaryAggregate = {
  components: number;
  invocations: number;
  locPerDollar: number | null;
  locPerDollarSampleSize: number;
  collaborators: number;
  hasVerifiableLocPerDollar: boolean;
  invocationsExact: boolean;
  invocationsPluginCoverage: ReadonlyMap<string, PluginRollupCoverage>;
};

export function sumDedupedInvocations(
  components: readonly AgentComponent[]
): InvocationsTotal {
  const representedPackIds = new Set<string>();
  let hasContributingChildRow = false;
  for (const component of components) {
    if (!PLUGIN_CHILD_KIND_SET.has(component.kind)) {
      continue;
    }
    if ((component.invocations ?? 0) > 0) {
      hasContributingChildRow = true;
    }
    for (const packId of component.packIds ?? []) {
      representedPackIds.add(packId);
    }
  }

  let invocations = 0;
  let exact = true;
  const pluginCoverage = new Map<string, PluginRollupCoverage>();
  for (const component of components) {
    if (component.kind !== AgentComponentKind.Plugin) {
      invocations += component.invocations ?? 0;
      continue;
    }
    const coverage = pluginRollupCoverage(
      component,
      representedPackIds,
      hasContributingChildRow
    );
    pluginCoverage.set(component.slug, coverage);
    const effect = COVERAGE_EFFECT[coverage];
    const rollup = component.invocations ?? 0;
    if (effect.counted) {
      invocations += rollup;
    }
    if (!effect.exactWhenApplied && rollup > 0) {
      exact = false;
    }
  }
  return { exact, invocations, pluginCoverage };
}

export function computeSummaryAggregate(
  components: readonly AgentComponent[],
  dedupePluginRollups = false,
  foldLocPerDollar?: LocPerDollarFold
): SummaryAggregate {
  const invocations =
    invocationsDerivation(dedupePluginRollups).reduce(components);
  const locPerDollarFold = foldLocPerDollar?.(components) ?? {
    locPerDollar: null,
    sampleSize: 0,
  };
  const collaborators = new Set(components.flatMap((c) => c.collaborators))
    .size;
  return {
    components: components.length,
    invocations: invocations.invocations,
    locPerDollar: locPerDollarFold.locPerDollar,
    locPerDollarSampleSize: locPerDollarFold.sampleSize,
    collaborators,
    hasVerifiableLocPerDollar: components.some((c) =>
      isLocPerDollarVerifiableKind(c.kind)
    ),
    invocationsExact: invocations.exact,
    invocationsPluginCoverage: invocations.pluginCoverage,
  };
}

export function computeSummaryAggregatePair(
  currentComponents: readonly AgentComponent[],
  previousComponents: readonly AgentComponent[] | undefined,
  dedupePluginRollups: boolean,
  folds?: LocPerDollarFoldPair
): { current: SummaryAggregate; previous: SummaryAggregate | undefined } {
  return {
    current: computeSummaryAggregate(
      currentComponents,
      dedupePluginRollups,
      folds?.current
    ),
    previous: previousComponents
      ? computeSummaryAggregate(
          previousComponents,
          dedupePluginRollups,
          folds?.previous
        )
      : undefined,
  };
}

export type LocPerDollarFold = (components: readonly AgentComponent[]) => {
  locPerDollar: number | null;
  sampleSize: number;
};

export type LocPerDollarFoldPair = {
  current?: LocPerDollarFold;
  previous?: LocPerDollarFold;
};

export const PluginRollupCoverage = {
  Represented: "represented",
  Independent: "independent",
  Unknown: "unknown",
} as const;
export type PluginRollupCoverage =
  (typeof PluginRollupCoverage)[keyof typeof PluginRollupCoverage];

const COVERAGE_EFFECT: Record<
  PluginRollupCoverage,
  { counted: boolean; exactWhenApplied: boolean }
> = {
  [PluginRollupCoverage.Represented]: {
    counted: false,
    exactWhenApplied: true,
  },
  [PluginRollupCoverage.Independent]: { counted: true, exactWhenApplied: true },
  [PluginRollupCoverage.Unknown]: { counted: false, exactWhenApplied: false },
};

export type InvocationsTotal = {
  invocations: number;
  exact: boolean;
  pluginCoverage: ReadonlyMap<string, PluginRollupCoverage>;
};

function pluginRollupCoverage(
  plugin: AgentComponent,
  representedPackIds: ReadonlySet<string>,
  hasContributingChildRow: boolean
): PluginRollupCoverage {
  const packIds = plugin.packIds;
  if (packIds === undefined) {
    return hasContributingChildRow
      ? PluginRollupCoverage.Unknown
      : PluginRollupCoverage.Independent;
  }
  return packIds.some((packId) => representedPackIds.has(packId))
    ? PluginRollupCoverage.Represented
    : PluginRollupCoverage.Independent;
}

const INVOCATIONS_WHAT_EXACT =
  "Total tool calls attributed to these components.";

const INVOCATIONS_DETAIL_EXACT = "across components in view";

const INVOCATIONS_DERIVATION = {
  deduped: {
    reduce: sumDedupedInvocations,
    explain: (exact: boolean) =>
      exact
        ? {
            what: INVOCATIONS_WHAT_EXACT,
            how: "Sum of each in-view component's recorded invocations. A plugin's total is the sum of its components, so the plugin's whole total is excluded once any component that could belong to it is in view — a filter hiding the rest undercounts that plugin rather than double-counting it. The time window scopes which components are counted.",
            detail: INVOCATIONS_DETAIL_EXACT,
          }
        : {
            what: INVOCATIONS_WHAT_EXACT,
            how: "Sum of each in-view component's recorded invocations. One plugin in view does not report which components belong to it, so its total is left out and some calls may be missing.",
            detail: "some calls may be missing",
          },
  },
  flat: {
    reduce: (components: readonly AgentComponent[]): InvocationsTotal => ({
      invocations: components.reduce((sum, c) => sum + (c.invocations ?? 0), 0),
      exact: true,
      pluginCoverage: EMPTY_PLUGIN_COVERAGE,
    }),
    explain: () => ({
      what: INVOCATIONS_WHAT_EXACT,
      how: "Sum of each in-view component's recorded invocations (per-component totals; the time window scopes which components are counted).",
      detail: INVOCATIONS_DETAIL_EXACT,
    }),
  },
} as const;

export const INVOCATIONS_DELTA_NOT_COMPARABLE = "Not comparable";

export function invocationsDerivation(dedupePluginRollups: boolean): {
  reduce: (components: readonly AgentComponent[]) => InvocationsTotal;
  explain: (exact: boolean) => {
    what: string;
    how: string;
    detail: string;
  };
} {
  return dedupePluginRollups
    ? INVOCATIONS_DERIVATION.deduped
    : INVOCATIONS_DERIVATION.flat;
}

const EMPTY_PLUGIN_COVERAGE: ReadonlyMap<string, PluginRollupCoverage> =
  new Map();

export function isInvocationsComparable(
  current: SummaryAggregate,
  previous: SummaryAggregate | undefined
): boolean {
  if (previous === undefined) {
    return true;
  }
  if (!(current.invocationsExact && previous.invocationsExact)) {
    return false;
  }
  for (const [slug, coverage] of current.invocationsPluginCoverage) {
    const before = previous.invocationsPluginCoverage.get(slug);
    if (before !== undefined && before !== coverage) {
      return false;
    }
  }
  return true;
}
