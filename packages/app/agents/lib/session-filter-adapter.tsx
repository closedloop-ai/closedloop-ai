import {
  SESSION_CHANGE_PRESENCE_OPTIONS,
  SESSION_COST_FILTER_OPTIONS,
  SESSION_PR_ASSOCIATION_OPTIONS,
} from "@repo/api/src/agent-session-filters";
import { SESSION_AUTONOMY_TIER_FILTER_OPTIONS } from "@repo/api/src/session-autonomy-tiers";
import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import { TOTAL_ESTIMATED_COST_ALIAS_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { ArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { artifactStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import type {
  FilterFacetGroup,
  TableFilterOption,
} from "@repo/design-system/components/ui/table-filters";
import { shortRepoName } from "../../branches/lib/branch-row";
import { toggleFacetValue } from "../../shared/lib/facet-filter";
import {
  parseFacetFilterParams,
  writeFacetFilterParams,
} from "../../shared/lib/facet-filter-params";
import {
  resolveOwnerChipLabel,
  resolveProjectChipLabel,
  type SessionOwnerNameResolver,
  type SessionProjectNameResolver,
} from "./session-active-filter-chips";
import { SESSION_FACET_FILTER_PARAMS } from "./session-facet-filter-params";
import {
  dedupeSessionStatusFacetValues,
  SESSION_STATUS_FILTER_OPTIONS,
} from "./session-status-filters";

export type SessionFacetFilters = {
  statuses: string[];
  userIds: string[];
  repositories: string[];
  harnesses: string[];
  models: string[];
  autonomyTiers: string[];
  costBuckets: string[];
  changePresence: string[];
  prAssociation: string[];
  projectIds: string[];
};

export const DEFAULT_SESSION_FACET_FILTERS: SessionFacetFilters = {
  statuses: [],
  userIds: [],
  repositories: [],
  harnesses: [],
  models: [],
  autonomyTiers: [],
  costBuckets: [],
  changePresence: [],
  prAssociation: [],
  projectIds: [],
};

export function parseSessionFacetFilterParams(
  params: Pick<URLSearchParams, "getAll">
): SessionFacetFilters {
  const parsed = parseFacetFilterParams(
    params,
    DEFAULT_SESSION_FACET_FILTERS,
    SESSION_FACET_FILTER_PARAMS
  );
  if (parsed.statuses.length === 0) {
    return parsed;
  }
  return {
    ...parsed,
    statuses: dedupeSessionStatusFacetValues(parsed.statuses),
  };
}

export function writeSessionFacetFilterParams(
  params: URLSearchParams,
  filters: SessionFacetFilters
): void {
  writeFacetFilterParams(params, filters, SESSION_FACET_FILTER_PARAMS);
}

export type SessionFilterFacetOptions = {
  statusOptions?: TableFilterOption[];
  includeChangePrFilters?: boolean;
  includeProjectFilter?: boolean;
  resolveOwnerName?: SessionOwnerNameResolver;
  resolveProjectName?: SessionProjectNameResolver;
};

const STATUS_OPTIONS: TableFilterOption[] = SESSION_STATUS_FILTER_OPTIONS.map(
  ({ value, label }) => ({ id: value, label })
);

const AUTONOMY_OPTIONS: TableFilterOption[] =
  SESSION_AUTONOMY_TIER_FILTER_OPTIONS.map(({ value, label }) => ({
    id: value,
    label,
  }));

const COST_OPTIONS: TableFilterOption[] = SESSION_COST_FILTER_OPTIONS.map(
  ({ id, label }) => ({ id, label })
);

const CHANGE_PRESENCE_OPTIONS: TableFilterOption[] =
  SESSION_CHANGE_PRESENCE_OPTIONS.map(({ id, label }) => ({ id, label }));

const PR_ASSOCIATION_OPTIONS: TableFilterOption[] =
  SESSION_PR_ASSOCIATION_OPTIONS.map(({ id, label }) => ({ id, label }));

function withSelectedValuesPresent(
  options: TableFilterOption[],
  selectedValues: readonly string[],
  formatFallbackLabel: (value: string) => string
): TableFilterOption[] {
  const present = new Set(options.map((option) => option.id));
  const withSelected = [...options];
  for (const value of selectedValues) {
    if (!present.has(value)) {
      withSelected.push({
        id: value,
        label: formatFallbackLabel(value),
        searchText: value,
      });
      present.add(value);
    }
  }
  return withSelected;
}

function ownerOptions(
  usage: AgentSessionUsageSummary | undefined,
  selectedUserIds: readonly string[],
  resolveOrgMemberName?: SessionOwnerNameResolver
): TableFilterOption[] {
  const options = (usage?.byUser ?? []).map((entry) => ({
    id: entry.userId,
    label: entry.userName,
    count: entry.sessionCount,
    searchText: `${entry.userName} ${entry.userEmail}`,
  }));
  return withSelectedValuesPresent(options, selectedUserIds, (value) =>
    resolveOwnerChipLabel(value, undefined, resolveOrgMemberName)
  );
}

function repositoryOptions(
  usage: AgentSessionUsageSummary | undefined,
  selectedRepositories: readonly string[]
): TableFilterOption[] {
  const options = (usage?.byRepository ?? []).map((entry) => ({
    id: entry.repositoryFullName,
    label: shortRepoName(entry.repositoryFullName),
    count: entry.sessionCount,
    searchText: entry.repositoryFullName,
  }));
  return withSelectedValuesPresent(
    options,
    selectedRepositories,
    shortRepoName
  );
}

function breakdownOptions<T extends { sessionCount: number }>(
  entries: readonly T[] | undefined,
  getValue: (entry: T) => string
): TableFilterOption[] {
  return (entries ?? []).map((entry) => {
    const value = getValue(entry);
    return {
      id: value,
      label: value,
      count: entry.sessionCount,
      searchText: value,
    };
  });
}

function modelFacetOptions(
  usage: AgentSessionUsageSummary | undefined,
  selectedModels: readonly string[]
): TableFilterOption[] {
  const options = breakdownOptions(
    usage?.modelFilterOptions,
    (entry) => entry.model
  );
  return withSelectedValuesPresent(options, selectedModels, (value) => value);
}

function projectOptions(
  usage: AgentSessionUsageSummary | undefined,
  selectedProjectIds: readonly string[],
  resolveOrgProjectName?: SessionProjectNameResolver
): TableFilterOption[] {
  const options = (usage?.byProject ?? []).map((entry) => ({
    id: entry.projectId,
    label: entry.projectName,
    count: entry.sessionCount,
    searchText: entry.projectName,
  }));
  return withSelectedValuesPresent(options, selectedProjectIds, (value) =>
    resolveProjectChipLabel(value, undefined, resolveOrgProjectName)
  );
}

export function sessionFilterFacetGroups(
  filters: SessionFacetFilters,
  onChange: (next: SessionFacetFilters) => void,
  usage?: AgentSessionUsageSummary,
  options?: SessionFilterFacetOptions
): FilterFacetGroup[] {
  const groups: FilterFacetGroup[] = [
    {
      id: "status",
      label: "Status",
      options: options?.statusOptions ?? STATUS_OPTIONS,
      selectedValues: filters.statuses,
      onToggle: (value) =>
        onChange({
          ...filters,
          statuses: toggleFacetValue(filters.statuses, value),
        }),
    },
    {
      id: "owner",
      label: "Owner",
      options: ownerOptions(usage, filters.userIds, options?.resolveOwnerName),
      selectedValues: filters.userIds,
      onToggle: (value) =>
        onChange({
          ...filters,
          userIds: toggleFacetValue(filters.userIds, value),
        }),
    },
    {
      id: "autonomy",
      label: "Autonomy",
      options: AUTONOMY_OPTIONS,
      selectedValues: filters.autonomyTiers,
      onToggle: (value) =>
        onChange({
          ...filters,
          autonomyTiers: toggleFacetValue(filters.autonomyTiers, value),
        }),
    },
    {
      id: "harness",
      label: "Harness",
      options: breakdownOptions(usage?.byHarness, (entry) => entry.harness),
      selectedValues: filters.harnesses,
      onToggle: (value) =>
        onChange({
          ...filters,
          harnesses: toggleFacetValue(filters.harnesses, value),
        }),
    },
    {
      id: "model",
      label: "Model",
      options: modelFacetOptions(usage, filters.models),
      emptyLabel: "No models in range",
      selectedValues: filters.models,
      onToggle: (value) =>
        onChange({
          ...filters,
          models: toggleFacetValue(filters.models, value),
        }),
    },
    {
      id: "cost",
      label: TOTAL_ESTIMATED_COST_ALIAS_LABEL,
      options: COST_OPTIONS,
      selectedValues: filters.costBuckets,
      onToggle: (value) =>
        onChange({
          ...filters,
          costBuckets: toggleFacetValue(filters.costBuckets, value),
        }),
    },
    {
      id: "repo",
      label: "Repository",
      options: repositoryOptions(usage, filters.repositories),
      selectedValues: filters.repositories,
      onToggle: (value) =>
        onChange({
          ...filters,
          repositories: toggleFacetValue(filters.repositories, value),
        }),
    },
  ];

  if (options?.includeChangePrFilters) {
    groups.splice(groups.length - 1, 0, {
      id: "changes",
      label: "Changes",
      options: CHANGE_PRESENCE_OPTIONS,
      selectedValues: filters.changePresence,
      onToggle: (value) =>
        onChange({
          ...filters,
          changePresence: toggleFacetValue(filters.changePresence, value),
        }),
    });
    groups.splice(groups.length - 1, 0, {
      id: "pr",
      label: "Pull request",
      options: PR_ASSOCIATION_OPTIONS,
      selectedValues: filters.prAssociation,
      onToggle: (value) =>
        onChange({
          ...filters,
          prAssociation: toggleFacetValue(filters.prAssociation, value),
        }),
    });
  }

  if (options?.includeProjectFilter) {
    groups.push({
      id: "project",
      label: "Project",
      options: projectOptions(
        usage,
        filters.projectIds,
        options.resolveProjectName
      ),
      emptyLabel: "No projects in range",
      selectedValues: filters.projectIds,
      onToggle: (value) =>
        onChange({
          ...filters,
          projectIds: toggleFacetValue(filters.projectIds, value),
        }),
    });
  }

  return groups;
}

export function useSessionFilterFacetGroups(
  filters: SessionFacetFilters,
  onChange: (next: SessionFacetFilters) => void,
  usage?: AgentSessionUsageSummary,
  options?: SessionFilterFacetOptions
): FilterFacetGroup[] {
  const groups = sessionFilterFacetGroups(filters, onChange, usage, options);

  return groups.map((group) =>
    group.id === "status"
      ? { ...group, options: championSessionStatusOptions(group.options) }
      : group
  );
}

function championSessionStatusOptions(
  options: readonly TableFilterOption[]
): TableFilterOption[] {
  return options.map((option) => {
    const facet = artifactStatusFacet(
      ArtifactStatusVocabulary.Session,
      option.id
    );
    const label = artifactStatusLabel(facet);
    return {
      ...option,
      content: (
        <ArtifactStatus
          facet={facet}
          variant={ArtifactStatusVariant.FilterOption}
        />
      ),
      id: option.id,
      label,
      searchText: label,
    };
  });
}

export function hasActiveSessionFacet(filters: SessionFacetFilters): boolean {
  return (
    filters.statuses.length > 0 ||
    filters.userIds.length > 0 ||
    filters.repositories.length > 0 ||
    filters.harnesses.length > 0 ||
    filters.models.length > 0 ||
    filters.autonomyTiers.length > 0 ||
    filters.costBuckets.length > 0 ||
    filters.changePresence.length > 0 ||
    filters.prAssociation.length > 0 ||
    filters.projectIds.length > 0
  );
}

export function hasAnyActiveSessionFacet(
  filters: SessionFacetFilters
): boolean {
  return hasActiveSessionFacet(filters);
}

export function withoutOwnerFacetValue(
  filters: SessionFacetFilters,
  userId: string
): SessionFacetFilters {
  return {
    ...filters,
    userIds: filters.userIds.filter((id) => id !== userId),
  };
}
