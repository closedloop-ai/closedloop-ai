import {
  AgentComponentSortDir,
  AgentComponentSortKey,
} from "@repo/api/src/types/agent-component";
import {
  runViewStateMigration,
  type ViewStateMigrationSpec,
} from "../../shared/lib/view-state-migration";

export const AGENTS_SAVED_VIEW_VERSION = 1;

export const AGENTS_SAVED_VIEW_UNVERSIONED = 0;

const AGENTS_SAVED_VIEW_VERSION_USAGE_DEFAULT_SORT = 1;

export const LEGACY_AGENTS_DEFAULT_SORT = {
  sortKey: AgentComponentSortKey.Name,
  sortDir: AgentComponentSortDir.Asc,
} as const;

export const USAGE_AGENTS_DEFAULT_SORT = {
  sortKey: AgentComponentSortKey.Invocations,
  sortDir: AgentComponentSortDir.Desc,
} as const;

export type AgentsSavedSort = {
  sortKey: AgentComponentSortKey;
  sortDir: AgentComponentSortDir;
};

export function migrateSavedSort(
  sort: AgentsSavedSort,
  fromVersion: number
): { sort: AgentsSavedSort; version: number } {
  const migrated = runViewStateMigration(
    AGENTS_SORT_MIGRATION_SPEC,
    sort,
    fromVersion
  );
  return { sort: migrated.value, version: migrated.version };
}

function rewriteLegacyDefaultSort(sort: AgentsSavedSort): AgentsSavedSort {
  const isLegacyDefault =
    sort.sortKey === LEGACY_AGENTS_DEFAULT_SORT.sortKey &&
    sort.sortDir === LEGACY_AGENTS_DEFAULT_SORT.sortDir;
  return isLegacyDefault ? { ...USAGE_AGENTS_DEFAULT_SORT } : sort;
}

const AGENTS_SORT_MIGRATION_SPEC: ViewStateMigrationSpec<AgentsSavedSort> = {
  currentVersion: AGENTS_SAVED_VIEW_VERSION,
  steps: [
    {
      apply: rewriteLegacyDefaultSort,
      version: AGENTS_SAVED_VIEW_VERSION_USAGE_DEFAULT_SORT,
    },
  ],
};
