import {
  AgentComponentKind,
  Harness,
} from "@repo/api/src/types/agent-component";
import {
  type AgentComponentFilters,
  normalizedSearch,
} from "@repo/api/src/utils/agent-component-reduce";
import { DATE_RANGE_LABELS, DateRange } from "../../shared/lib/format-utils";
import { HARNESS_META, kindMeta } from "./component-meta";

export const ALL_TYPES = "all" as const;

export type AgentsTypeTabValue = AgentComponentKind | typeof ALL_TYPES;

const LEADING_LAST_RE = /^Last\s+/i;

export function agentsWindowNoun(timeRange: DateRange): string {
  return DATE_RANGE_LABELS[timeRange]
    .replace(LEADING_LAST_RE, "")
    .toLowerCase();
}

export function emptyStateMessage(
  activeKindTab: AgentsTypeTabValue,
  timeRange: DateRange,
  hasActiveFacetOrSearch: boolean,
  isHonestPluginsEmpty: boolean,
  harnessScope?: string
): string {
  if (isHonestPluginsEmpty) {
    const scopeSuffix = harnessScope ? ` for ${harnessScope}` : "";
    return `No plugins installed${scopeSuffix}.`;
  }
  if (hasActiveFacetOrSearch) {
    return "No components match the current filters.";
  }
  const kindNoun =
    activeKindTab === ALL_TYPES
      ? "components"
      : kindMeta(activeKindTab).plural.toLowerCase();
  if (timeRange === DateRange.AllTime) {
    return `No ${kindNoun} yet.`;
  }
  const windowLabel = agentsWindowNoun(timeRange);
  if (activeKindTab === AgentComponentKind.Plugin) {
    return `No plugins used in the last ${windowLabel}.`;
  }
  return `No ${kindNoun} in the last ${windowLabel}.`;
}

export function pluginHarnessScope(
  activeKindTab: AgentsTypeTabValue,
  filters: AgentComponentFilters
): string | undefined {
  const harnessOnly =
    filters.harnesses.length === 1 &&
    filters.collaborators.length === 0 &&
    filters.sources.length === 0 &&
    normalizedSearch(filters) === "";
  if (activeKindTab !== AgentComponentKind.Plugin || !harnessOnly) {
    return undefined;
  }
  const only = filters.harnesses[0];
  if (only === Harness.Both) {
    return undefined;
  }
  return HARNESS_META[only].label;
}

export function hasActiveAgentsFacetOrSearch(
  filters: AgentComponentFilters
): boolean {
  return (
    filters.collaborators.length > 0 ||
    filters.sources.length > 0 ||
    filters.harnesses.length > 0 ||
    normalizedSearch(filters) !== ""
  );
}

export function isHonestAgentsPluginsEmpty(
  activeKindTab: AgentsTypeTabValue,
  timeRange: DateRange,
  filters: AgentComponentFilters
): boolean {
  return (
    activeKindTab === AgentComponentKind.Plugin &&
    timeRange === DateRange.AllTime &&
    (!hasActiveAgentsFacetOrSearch(filters) ||
      pluginHarnessScope(activeKindTab, filters) !== undefined)
  );
}
