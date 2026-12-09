import type { AgentComponent } from "../types/agent-component.ts";
import {
  AgentComponentKind,
  AgentComponentSortDir,
  AgentComponentSortKey,
  Harness,
} from "../types/agent-component.ts";
import { labelize } from "./string.ts";

const KIND_PLURAL: Record<AgentComponentKind, string> = {
  [AgentComponentKind.Subagent]: "Agents",
  [AgentComponentKind.Command]: "Commands",
  [AgentComponentKind.Skill]: "Skills",
  [AgentComponentKind.Workflow]: "Workflows",
  [AgentComponentKind.Plugin]: "Plugins",
  [AgentComponentKind.Mcp]: "MCPs",
  [AgentComponentKind.Tool]: "Tools",
  [AgentComponentKind.Orchestration]: "Orchestration",
  [AgentComponentKind.Hook]: "Hooks",
  [AgentComponentKind.Config]: "Memory & config",
};

export const HARNESS_LABEL: Record<Harness, string> = {
  [Harness.Both]: "Multiple harnesses",
  [Harness.Claude]: "Claude",
  [Harness.Codex]: "Codex",
  [Harness.Opencode]: "OpenCode",
};

/**
 * The individual harnesses offered as selectable Harness filter options
 * (FEA-4336) — every real `Harness` value EXCEPT the synthetic `Both`
 * ("Multiple harnesses") combined value, which is not a distinct harness a user
 * would filter on. Derived from the full `Harness` value set so a newly added
 * individual harness automatically becomes a filter option, while the combined
 * `Both` sentinel stays excluded from the menu. Its counterpart on the count
 * side is `harnessFacetsOf`.
 */
const HARNESS_FILTER_OPTION_ORDER: readonly Harness[] = Object.values(
  Harness
).filter((h) => h !== Harness.Both);

/**
 * FEA-4086 / ISS-4386 / ISS-14341: the harness facets a row belongs to. A single
 * harness belongs to its own facet. A `Both` row belongs to `Both` plus the
 * individual harnesses it ran in (`row.harnesses`); a `Both` row from a producer
 * that does not carry that set belongs to every individual facet, as before.
 * Shared by the facet counts and `harnessMatchesFacet`, so a count always
 * previews the rows its option selects.
 */
function harnessFacetsOf(
  row: Pick<AgentComponent, "harness" | "harnesses">
): Harness[] {
  if (row.harness !== Harness.Both) {
    return [row.harness];
  }
  const ranIn = row.harnesses?.filter((h) => h !== Harness.Both) ?? [];
  if (ranIn.length === 0) {
    return [Harness.Both, ...HARNESS_FILTER_OPTION_ORDER];
  }
  return [Harness.Both, ...new Set(ranIn)];
}

export function kindPlural(kind: string): string {
  const known = KIND_PLURAL[kind as AgentComponentKind];
  if (known) {
    return known;
  }
  const label = labelize(kind);
  return `${label}s`;
}

export const AGENT_COMPONENT_KIND_ORDER: readonly AgentComponentKind[] = [
  AgentComponentKind.Subagent,
  AgentComponentKind.Command,
  AgentComponentKind.Skill,
  AgentComponentKind.Workflow,
  AgentComponentKind.Plugin,
  AgentComponentKind.Mcp,
  AgentComponentKind.Tool,
  AgentComponentKind.Orchestration,
  AgentComponentKind.Hook,
  AgentComponentKind.Config,
];

export type AgentComponentFilters = {
  kinds: AgentComponentKind[];

  collaborators: string[];
  sources: string[];
  harnesses: Harness[];
  search: string;
};

export const DEFAULT_AGENT_COMPONENT_FILTERS: AgentComponentFilters = {
  kinds: [],
  collaborators: [],
  sources: [],
  harnesses: [],
  search: "",
};

export function filterAgentComponentRows(
  rows: AgentComponent[],
  filters: AgentComponentFilters,
  honestSourceEnabled = false
): AgentComponent[] {
  const searchLower = normalizedSearch(filters).toLowerCase();
  return rows.filter((row) => {
    const source = sourceFacetValue(row, honestSourceEnabled);
    return (
      (filters.kinds.length === 0 || filters.kinds.includes(row.kind)) &&
      (filters.collaborators.length === 0 ||
        row.collaborators.some((c) => filters.collaborators.includes(c))) &&
      (filters.sources.length === 0 ||
        (source !== null && filters.sources.includes(source))) &&
      (filters.harnesses.length === 0 ||
        harnessMatchesFacet(row, filters.harnesses)) &&
      (searchLower === "" || row.name.toLowerCase().includes(searchLower))
    );
  });
}

export function normalizedSearch(filters: AgentComponentFilters): string {
  return filters.search.trim();
}

/**
 * FEA-4086 / ISS-4386 / ISS-14341: does a row satisfy the selected harness
 * facet? A multi-harness (`Both`) row matches `Both` and each individual harness
 * it ran in, never one it did not (see {@link harnessFacetsOf}).
 */
export function harnessMatchesFacet(
  row: Pick<AgentComponent, "harness" | "harnesses">,
  selected: readonly string[]
): boolean {
  return harnessFacetsOf(row).some((facet) => selected.includes(facet));
}

function isStringKey(key: AgentComponentSortKey): boolean {
  return (
    key === AgentComponentSortKey.Name ||
    key === AgentComponentSortKey.Type ||
    key === AgentComponentSortKey.Source ||
    key === AgentComponentSortKey.Harness
  );
}

function sortValueOf(
  row: AgentComponent,
  key: AgentComponentSortKey
): string | number {
  switch (key) {
    case AgentComponentSortKey.Name:
      return row.name;
    case AgentComponentSortKey.Type:
      return kindPlural(row.kind);
    case AgentComponentSortKey.Metric:
      return row.locPerDollar ?? Number.NEGATIVE_INFINITY;
    case AgentComponentSortKey.Source:
      return row.source;
    case AgentComponentSortKey.Harness:
      return row.harness;
    case AgentComponentSortKey.Invocations:
      return row.invocations ?? Number.NEGATIVE_INFINITY;
    case AgentComponentSortKey.Sessions:
      return row.sessions ?? Number.NEGATIVE_INFINITY;
    default: {
      const _exhaustive: never = key;
      return _exhaustive;
    }
  }
}

export function sortAgentComponentRows(
  rows: AgentComponent[],
  key: AgentComponentSortKey,
  dir: AgentComponentSortDir
): AgentComponent[] {
  const stringKey = isStringKey(key);
  const decorated = rows.map((row) => ({
    row,
    sortKey: sortValueOf(row, key),
  }));
  decorated.sort((a, b) => {
    const compared = stringKey
      ? (a.sortKey as string).localeCompare(b.sortKey as string)
      : (a.sortKey as number) - (b.sortKey as number);
    return dir === AgentComponentSortDir.Asc ? compared : -compared;
  });
  return decorated.map((entry) => entry.row);
}

export type AgentComponentActiveFilters = {
  kinds: AgentComponentKind[];

  collaborators: string[];
  sources: string[];
  harnesses: Harness[];
  search: string;
};

export type AgentComponentFacetOption = {
  id: string;
  label: string;
  count: number;
};

export type AgentComponentFacetCounts = {
  collaborators: AgentComponentFacetOption[];
  sources: AgentComponentFacetOption[];
  harnesses: AgentComponentFacetOption[];
};

/**
 * Compute per-option counts for the Collaborators, Source, and Harness filter
 * facets.
 *
 * **Counting strategy**: counts are derived from `rows` (already narrowed by
 * the active type-tab and other active facets) so they reflect how many items
 * each option would add on top of the current narrowing — not the total corpus.
 * This is the same UX convention used by the Branches filter menu.
 *
 * **Zero-count options**: `allRows` provides the complete inventory so that
 * every value that could ever appear is present in the returned options, even
 * when its count drops to zero under the active narrowing. The UI renders
 * zero-count options grayed rather than hiding them.
 *
 * **Harness self-exclusion**: unlike Collaborators/Source, the Harness facet
 * counts from `harnessCountRows` — the corpus filtered by every OTHER active
 * facet but with the harness filter itself CLEARED — instead of from `rows`.
 * Since the individual harness options are the only union path (checking the
 * relevant boxes = the old combined "Multiple harnesses"), counting the harness
 * options off the already-harness-narrowed `rows` would zero-out an un-checked
 * harness:
 * e.g. once Claude is checked, `rows` has dropped every Codex-only component, so
 * Codex would read 0 even though checking it adds those rows back through the OR
 * predicate (whitlockk, FEA-4336). Counting off the harness-cleared set makes each
 * option honestly preview how many rows toggling it would surface. When the
 * caller does not supply `harnessCountRows` (harness filter inactive), the two
 * sets are identical and `rows` is used.
 *
 * @param rows     Already-filtered rows (type-tab + other active facets applied).
 * @param allRows  Full inventory corpus — used to discover the complete value
 *                 universe for zero-count inclusion.
 * @param _activeFilters  Current filter state (reserved for future per-dimension
 *                 "hypothetical" counting; not used for the collaborator/source
 *                 dimensions because `rows` is already filtered at call-site).
 * @param harnessCountRows  Rows filtered by every active facet EXCEPT harness,
 *                 used only for the harness option counts so an active harness
 *                 filter does not zero-out the other harness's union preview.
 *                 Defaults to `rows` when the caller omits it.
 * @param honestSourceEnabled  ISS-5009. When true, the Source options and counts
 *                 key on {@link sourceFacetValue} instead of the raw
 *                 `row.source`, and a row with no real provenance leaves the
 *                 Source facet entirely rather than contributing its own
 *                 identity key as a filterable "source". MUST be the same value
 *                 the membership predicate (`filterAgentComponentRows`) is given
 *                 — an option counted under one projection and matched under the
 *                 other selects zero rows. Defaults to `false` (today's
 *                 behavior) so a caller that has not adopted the flag is
 *                 unchanged.
 */
export function countFacetValues(
  rows: AgentComponent[],
  allRows: AgentComponent[],
  _activeFilters: AgentComponentActiveFilters,
  harnessCountRows: AgentComponent[] = rows,
  honestSourceEnabled = false
): AgentComponentFacetCounts {
  const collaboratorCounts = new Map<string, number>();
  const sourceCounts = new Map<string, number>();
  const harnessCounts = new Map<Harness, number>();

  for (const row of rows) {
    for (const collaborator of new Set(row.collaborators)) {
      collaboratorCounts.set(
        collaborator,
        (collaboratorCounts.get(collaborator) ?? 0) + 1
      );
    }

    const source = sourceFacetValue(row, honestSourceEnabled);
    if (source !== null) {
      sourceCounts.set(source, (sourceCounts.get(source) ?? 0) + 1);
    }
  }

  for (const row of harnessCountRows) {
    // FEA-4086 / ISS-14341: the same facet set the membership predicate
    // `harnessMatchesFacet` matches on, so a count previews exactly the rows its
    // option selects.
    for (const facet of harnessFacetsOf(row)) {
      harnessCounts.set(facet, (harnessCounts.get(facet) ?? 0) + 1);
    }
  }

  const allCollaborators = new Set<string>();
  const allSources = new Set<string>();

  for (const row of allRows) {
    for (const collaborator of row.collaborators) {
      allCollaborators.add(collaborator);
    }

    const source = sourceFacetValue(row, honestSourceEnabled);
    if (source !== null) {
      allSources.add(source);
    }
  }

  const collaboratorOptions: AgentComponentFacetOption[] = [...allCollaborators]
    .sort((a, b) => a.localeCompare(b))
    .map((collaborator) => ({
      id: collaborator,
      label: collaborator,
      count: collaboratorCounts.get(collaborator) ?? 0,
    }));

  const sourceOptions: AgentComponentFacetOption[] = [...allSources]
    .sort((a, b) => a.localeCompare(b))
    .map((source) => ({
      id: source,
      label: source,
      count: sourceCounts.get(source) ?? 0,
    }));

  // had rows. A component whose rolled-up harness is `Both` is counted under each
  // individual option it ran in (`harnessFacetsOf`), and `harnessMatchesFacet`
  // surfaces it under those same options, so the union of the individual
  // harnesses covers it without a dedicated combined option.
  const harnessOptions: AgentComponentFacetOption[] =
    HARNESS_FILTER_OPTION_ORDER.map((h) => ({
      id: h,
      label: HARNESS_LABEL[h],
      count: harnessCounts.get(h) ?? 0,
    }));

  return {
    collaborators: collaboratorOptions,
    sources: sourceOptions,
    harnesses: harnessOptions,
  };
}

/**
 * ISS-5009: the Source value a row participates in the Source FACET as — its
 * option id, its count key, AND the value the membership predicate compares
 * against. `null` means the row has no source worth filtering on and is excluded
 * from all three.
 *
 * One helper for all three on purpose. The honest projection and the legacy
 * `source` diverge for every row whose provenance chain wins on a branch the
 * legacy chain cannot reach, so gating only the option universe would leave the
 * flag-ON menu offering a value (`"user"`) that the membership predicate tests
 * against the legacy identity-key echo — an option with a positive count that
 * selects ZERO rows and empties the catalog. Strictly worse than the echo it
 * replaces.
 *
 * `honestEnabled` is a PARAMETER, never a hook read: this is a pure data/logic
 * module with no React dependency (mirroring `kindPlural` / `harnessFacetsOf`
 * above), so the React layer resolves the flag ONCE and threads the same value
 * into every consumer. With the flag off — or against a server that predates
 * `honestSource` and therefore omits it — this returns the legacy
 * `component.source` and every facet behaves byte-identically to today.
 *
 * Deliberately NOT used by `sortValueOf`: sort ordering by Source still compares
 * the legacy value. A column of em dashes ordered by a hidden key is
 * deterministic and contradicts nothing on screen, unlike a filter menu that
 * offers values no row can match, so the comparator is left alone to bound scope
 * (documented accepted risk, ISS-5009 plan rev 3).
 */
export function sourceFacetValue(
  component: AgentComponent,
  honestEnabled: boolean
): string | null {
  const honest = component.honestSource;
  if (honestEnabled && honest) {
    return honest.hasProvenance ? honest.source : null;
  }
  return component.source;
}
