import { ArtifactGroupByMode } from "@repo/api/src/types/artifact-group-by-mode";
import type { DisplayedArtifactStatus } from "@repo/api/src/types/artifact-status";
import { ARTIFACT_STATUS_UNKNOWN_LABEL } from "@repo/api/src/types/artifact-status-display";
import { statusDisplayRank } from "@repo/api/src/types/artifact-status-display-order";
import { artifactStatusRootRank } from "@repo/api/src/types/artifact-status-rank";
import type { Priority } from "@repo/api/src/types/common";
import type { ArtifactStatus } from "@repo/api/src/types/document";
import type { BasicUser } from "@repo/api/src/types/user";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { ARTIFACT_STATUS_LABELS } from "@repo/app/projects/lib/project-constants";
import { groupRowEntries } from "@repo/app/shared/lib/table-grouping";
import {
  compareAssigneeNames,
  getUserDisplayName,
  UNASSIGNED_ASSIGNEE_LABEL,
} from "@repo/app/shared/lib/user-utils";
import { TableGroupOrder } from "@repo/design-system/components/ui/table-toolbar-model";
import {
  comparePriorityByRank,
  isPriorityValue,
  PRIORITY_LABEL_NONE,
  priorityLabel,
} from "@repo/design-system/lib/priority-order";

export const GroupByMode = ArtifactGroupByMode;
export type GroupByMode = ArtifactGroupByMode;

export type GroupByNonNone = Exclude<GroupByMode, typeof GroupByMode.None>;

export type GroupSectionDescriptor = {
  key: string;
  label: string;
  mode: GroupByNonNone;
  status?: string | null;
  artifactType?: string;
  priority?: Priority | null;
  isUnknownPriority?: boolean;
  assignee?: BasicUser | null;
  root?: DisplayedArtifactStatus;
};

const NO_PRIORITY_KEY = "priority:none";
const PRIORITY_VALUE_KEY_PREFIX = "priority:value:";
const NULL_STATUS_KEY = "status:null";

export const NO_PRIORITY_LABEL = PRIORITY_LABEL_NONE;
const UNASSIGNED_KEY = "unassigned";

function statusDescriptor(
  status: string | null,
  artifactType?: string
): GroupSectionDescriptor {
  if (status === null) {
    return {
      artifactType,
      key: NULL_STATUS_KEY,
      label: ARTIFACT_STATUS_UNKNOWN_LABEL,
      mode: GroupByMode.Status,
      status,
    };
  }
  return {
    key: status,
    label:
      status in ARTIFACT_STATUS_LABELS
        ? ARTIFACT_STATUS_LABELS[status as ArtifactStatus]
        : status,
    mode: GroupByMode.Status,
    status,
    artifactType,
  };
}

function priorityDescriptor(priority: string | null): GroupSectionDescriptor {
  const knownPriority: Priority | null =
    priority && isPriorityValue(priority) ? priority : null;
  return {
    key: prioritySectionKey(priority),
    label: priorityLabel(priority),
    mode: GroupByMode.Priority,
    priority: knownPriority,
    isUnknownPriority: priority !== null && knownPriority === null,
  };
}

function assigneeDescriptor(
  assignee: BasicUser | null
): GroupSectionDescriptor {
  return {
    key: assignee?.id ?? UNASSIGNED_KEY,
    label: assignee ? getUserDisplayName(assignee) : UNASSIGNED_ASSIGNEE_LABEL,
    mode: GroupByMode.Assignee,
    assignee,
  };
}

function descriptorForItem(
  item: DocumentRowItem,
  mode: GroupByNonNone,
  options: GroupByModeOptions
): GroupSectionDescriptor {
  if (mode === GroupByMode.Status) {
    const artifactType = item.kind === "project" ? undefined : item.data.type;
    const retainedStatus = options.statusEvidence?.(item);
    return statusDescriptor(
      retainedStatus === undefined ? item.data.status : retainedStatus,
      artifactType
    );
  }
  if (mode === GroupByMode.Priority) {
    return priorityDescriptor(item.data.priority ?? null);
  }
  return assigneeDescriptor(item.data.assignee ?? null);
}

function compareStatusSections(
  a: GroupSectionDescriptor,
  b: GroupSectionDescriptor
): number {
  return statusDisplayRank(a.status) - statusDisplayRank(b.status);
}

function comparePrioritySections(
  a: GroupSectionDescriptor,
  b: GroupSectionDescriptor
): number {
  const aPriority = priorityKeyValue(a.key);
  const bPriority = priorityKeyValue(b.key);
  const priorityDelta = comparePriorityByRank(aPriority, bPriority);
  if (priorityDelta !== 0) {
    return priorityDelta;
  }
  if (aPriority === null || bPriority === null) {
    if (aPriority === bPriority) {
      return 0;
    }
    return aPriority === null ? 1 : -1;
  }
  return compareSectionKeys(a.key, b.key);
}

function compareAssigneeSections(
  a: GroupSectionDescriptor,
  b: GroupSectionDescriptor
): number {
  return compareAssigneeNames(a.assignee, b.assignee);
}

function compareSections(
  a: GroupSectionDescriptor,
  b: GroupSectionDescriptor,
  rootFirst: boolean
): number {
  if (a.mode !== b.mode) {
    return 0;
  }
  if (a.mode === GroupByMode.Status) {
    return rootFirst
      ? compareRootFirstStatusSections(a, b)
      : compareStatusSections(a, b);
  }
  if (a.mode === GroupByMode.Priority) {
    return comparePrioritySections(a, b);
  }
  return compareAssigneeSections(a, b);
}

export function groupByMode<T>(
  values: T[],
  getRow: (value: T) => DocumentRowItem,
  mode: GroupByNonNone,
  options: GroupByModeOptions = {}
): Array<{ descriptor: GroupSectionDescriptor; values: T[] }> {
  const sectionRoot =
    mode === GroupByMode.Status ? options.sectionRoot : undefined;
  const rootFirst = sectionRoot !== undefined;
  return groupRowEntries(
    values,
    (value): SectionContribution => {
      const row = getRow(value);
      const descriptor = descriptorForItem(row, mode, options);
      return { descriptor, key: descriptor.key, root: sectionRoot?.(row) };
    },
    ({ descriptor, root }, value): SectionBucket<T> => ({
      descriptor: root === undefined ? descriptor : { ...descriptor, root },
      items: [value],
      label: descriptor.label,
      rootRank: artifactStatusRootRank(root),
    }),
    {
      appendContribution: mergeSectionRoot,
      compare: ([, a], [, b]) =>
        compareSections(a.descriptor, b.descriptor, rootFirst),
      order: TableGroupOrder.Ascending,
    }
  ).map(([, bucket]) => ({
    descriptor: bucket.descriptor,
    values: bucket.items,
  }));
}

export const GROUP_BY_LABELS: Record<GroupByMode, string> = {
  [GroupByMode.None]: "None",
  [GroupByMode.Status]: "Status",
  [GroupByMode.Assignee]: "Assignee",
  [GroupByMode.Priority]: "Priority",
};

export type GroupByModeOptions = {
  sectionRoot?: (item: DocumentRowItem) => DisplayedArtifactStatus;
  statusEvidence?: (item: DocumentRowItem) => string | null | undefined;
};

type SectionContribution = {
  descriptor: GroupSectionDescriptor;
  key: string;
  root: DisplayedArtifactStatus | undefined;
};

type SectionBucket<T> = {
  descriptor: GroupSectionDescriptor;
  items: T[];
  label: string;
  rootRank: number;
};

function compareRootFirstStatusSections(
  a: GroupSectionDescriptor,
  b: GroupSectionDescriptor
): number {
  const rootDelta =
    artifactStatusRootRank(a.root) - artifactStatusRootRank(b.root);
  if (rootDelta !== 0) {
    return rootDelta;
  }
  const rawDelta = statusDisplayRank(a.status) - statusDisplayRank(b.status);
  if (rawDelta !== 0) {
    return rawDelta;
  }
  if (a.key === b.key) {
    return 0;
  }
  return compareSectionKeys(a.key, b.key);
}

function priorityKeyValue(key: string): string | null {
  if (key === NO_PRIORITY_KEY) {
    return null;
  }
  return key.startsWith(PRIORITY_VALUE_KEY_PREFIX)
    ? key.slice(PRIORITY_VALUE_KEY_PREFIX.length)
    : key;
}

function compareSectionKeys(aKey: string, bKey: string): number {
  if (aKey === bKey) {
    return 0;
  }
  return aKey < bKey ? -1 : 1;
}

function prioritySectionKey(priority: string | null): string {
  return priority === null
    ? NO_PRIORITY_KEY
    : `${PRIORITY_VALUE_KEY_PREFIX}${priority}`;
}

function mergeSectionRoot<T>(
  bucket: SectionBucket<T>,
  { root }: SectionContribution
): void {
  const rank = artifactStatusRootRank(root);
  if (root !== undefined && rank < bucket.rootRank) {
    bucket.descriptor = { ...bucket.descriptor, root };
    bucket.rootRank = rank;
  }
}
