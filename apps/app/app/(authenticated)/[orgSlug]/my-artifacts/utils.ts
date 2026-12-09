import {
  type ArtifactStatus,
  DOCUMENT_LIST_DEFAULT_RECENCY_DAYS,
  DOCUMENT_LIST_MAX_LIMIT,
  DOCUMENT_LIST_MAX_OFFSET,
  DocumentListRecency,
  DocumentStatus,
  type DocumentWithProject,
  type FindDocumentsOptions,
  IssueStatus,
} from "@repo/api/src/types/document";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { isDocumentRowItem } from "@repo/app/documents/components/table/row-type-registry";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { matchesFilter } from "@repo/app/documents/lib/document-filter";
import { isNavigableDocument } from "@repo/app/documents/lib/document-navigation";
import type { MyTasksArtifactFilters } from "./types";

type DocumentRowItemOnly = Extract<DocumentRowItem, { kind: "document" }>;

export const EMPTY_FILTERS: MyTasksArtifactFilters = {
  priorities: [],
  projectIds: [],
  statuses: [],
};

export const DISPLAY_GROUPS: {
  key: string;
  label: string;
  statuses: ArtifactStatus[];
}[] = [
  {
    key: "backlog",
    label: "Backlog",
    statuses: [DocumentStatus.Draft, IssueStatus.Triage, IssueStatus.Backlog],
  },
  { key: "todo", label: "To Do", statuses: [IssueStatus.Todo] },
  {
    key: "in_progress",
    label: "In Progress",
    statuses: [IssueStatus.InProgress],
  },
  {
    key: "in_review",
    label: "In Review",
    statuses: [DocumentStatus.InReview],
  },
  {
    key: "blocked",
    label: "Blocked / Changes",
    statuses: [DocumentStatus.ChangesRequested, IssueStatus.Blocked],
  },
  { key: "approved", label: "Approved", statuses: [DocumentStatus.Approved] },
  { key: "executed", label: "Executed", statuses: [DocumentStatus.Executed] },
  { key: "done", label: "Done", statuses: [IssueStatus.Done] },
  {
    key: "closed",
    label: "Closed",
    statuses: [DocumentStatus.Obsolete, IssueStatus.Canceled],
  },
];

export function buildArtifactListParams(
  assigneeId: string | null,
  page: { limit: number; offset: number },
  recencyWindowEnabled = false,
  windowRemoved = false
): FindDocumentsOptions {
  return {
    assigneeId: assigneeId ?? undefined,
    limit: Math.max(1, Math.min(page.limit, DOCUMENT_LIST_MAX_LIMIT)),
    offset: Math.max(0, Math.min(page.offset, DOCUMENT_LIST_MAX_OFFSET)),
    ...resolveRecencyParams(recencyWindowEnabled, windowRemoved),
  };
}

export function applyClientFilters(
  artifacts: DocumentWithProject[],
  filters: MyTasksArtifactFilters
): DocumentWithProject[] {
  return artifacts.filter((artifact) => {
    if (
      filters.projectIds.length > 0 &&
      !(artifact.projectId && filters.projectIds.includes(artifact.projectId))
    ) {
      return false;
    }
    if (
      filters.statuses.length > 0 &&
      !filters.statuses.includes(artifact.status)
    ) {
      return false;
    }
    if (
      filters.priorities.length > 0 &&
      !filters.priorities.includes(artifact.priority ?? PRIORITY_UNSET_VALUE)
    ) {
      return false;
    }
    return true;
  });
}

export function hasActiveFilters(filters: MyTasksArtifactFilters): boolean {
  return (
    filters.projectIds.length > 0 ||
    filters.statuses.length > 0 ||
    filters.priorities.length > 0
  );
}

export function selectKanbanArtifacts(input: {
  rootItems: DocumentRowItem[];
  filterText: string;
  isAnyFilterActive: boolean;
  applyFilters: (items: DocumentRowItemOnly[]) => DocumentRowItem[];
}): DocumentRowData[] {
  const docItems = input.rootItems.filter(isDocumentRowItem);
  const searched = input.filterText.trim()
    ? docItems.filter((item) => matchesFilter(item.data, input.filterText))
    : docItems;
  const filtered = input.isAnyFilterActive
    ? input.applyFilters(searched).filter(isDocumentRowItem)
    : searched;
  return filtered
    .map((item) => item.data)
    .filter((doc) => isNavigableDocument(doc));
}

export function resolveRecencyParams(
  recencyWindowEnabled: boolean,
  windowRemoved: boolean
): Pick<FindDocumentsOptions, "recencyDays" | "includeArchivedProjects"> {
  if (!recencyWindowEnabled) {
    return {};
  }
  if (windowRemoved) {
    return {
      recencyDays: DocumentListRecency.All,
      includeArchivedProjects: true,
    };
  }
  return {
    recencyDays: DOCUMENT_LIST_DEFAULT_RECENCY_DAYS,
    includeArchivedProjects: false,
  };
}
