"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { Priority } from "@repo/api/src/types/common";
import {
  DocumentType,
  type FindDocumentsOptions,
} from "@repo/api/src/types/document";
import { ArtifactList } from "@repo/app/artifacts/components/artifact-list";
import { artifactListPersistenceKey } from "@repo/app/artifacts/components/artifact-list-model";
import { artifactListLoadingLabel } from "@repo/app/artifacts/lib/artifact-list-state";
import { useDocumentsCreateAction } from "@repo/app/documents/components/index/documents-create-action";
import {
  DOCUMENTS_INDEX_PAGE_SIZE_KEY,
  DOCUMENTS_INDEX_SCROLL_KEY,
  DOCUMENTS_INDEX_SORT_KEY,
  DOCUMENTS_INDEX_STORAGE_KEY,
} from "@repo/app/documents/components/index/documents-index-keys";
import {
  documentsKeysetArtifactListProps,
  useReportedDocumentsKeysetState,
} from "@repo/app/documents/components/index/documents-keyset-paged-props";
import { DocumentsListBulkActions } from "@repo/app/documents/components/index/documents-list-bulk-actions";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import {
  SORT_KEYS,
  SortKey,
} from "@repo/app/documents/components/table/sort-keys";
import { useUpdateDocument } from "@repo/app/documents/hooks/use-documents";
import { useDocumentsIndexPaging } from "@repo/app/documents/hooks/use-documents-index-paging";
import { useDocumentsUniversalKeysetRead } from "@repo/app/documents/hooks/use-documents-universal-keyset-read";
import { DOCUMENTS_DEFAULT_DATE_RANGE } from "@repo/app/documents/lib/documents-list-defaults";
import { validArtifactDateRange } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-date-dimension";
import {
  ARTIFACT_LIST_DOCUMENTS_VIEW,
  ARTIFACT_LIST_SORT_LINK_ALIASES,
  useArtifactListRememberedView,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import { PagedListLoading } from "@repo/app/shared/components/paged-list-loading";
import { useIsMounted } from "@repo/app/shared/hooks/use-is-mounted";
import { usePagedListIdentity } from "@repo/app/shared/hooks/use-paged-list-source";
import { useSortParams } from "@repo/app/shared/hooks/use-sort-params";
import {
  useViewStateKey,
  useViewStateKeyResolution,
} from "@repo/app/shared/hooks/use-view-state-key";
import {
  DATE_RANGES,
  dateRangeToLookbackDays,
} from "@repo/app/shared/lib/format-utils";
import { useOrgUsersPopoverQuery } from "@repo/app/users/hooks/use-org-users-as-popover-users";
import { useCallback, useMemo, useState } from "react";

export function DocumentsUniversalIndexView({
  nestedRows,
}: Readonly<{ nestedRows?: boolean }>) {
  const onRequestCreate = useDocumentsCreateAction();
  const scrollKey = useViewStateKey(DOCUMENTS_INDEX_SCROLL_KEY);
  const { key: expansionStorageKey, isReady: expansionKeyReady } =
    useViewStateKeyResolution(DOCUMENTS_INDEX_STORAGE_KEY);
  const legacyPageSizeKey = useViewStateKey(DOCUMENTS_INDEX_PAGE_SIZE_KEY);
  const isMounted = useIsMounted();
  const remembered = useArtifactListRememberedView({
    declaration: ARTIFACT_LIST_DOCUMENTS_VIEW,
    legacyPageSizeKey,
    legacyPreferenceKey: artifactListPersistenceKey(expansionStorageKey),
    rememberedViewKey: DOCUMENTS_INDEX_STORAGE_KEY,
  });
  const isDateRangeReady = isMounted && expansionKeyReady && remembered.isReady;
  const rememberedRange = validArtifactDateRange(
    remembered.value.dateRange,
    DOCUMENTS_DEFAULT_DATE_RANGE
  );
  const [reportedRecency, setReportedRecency] =
    useState<ReportedRecency | null>(null);
  const recencyDays = documentsIndexRecencyDays({
    reportedRecency,
    storageKey: expansionStorageKey,
    rememberedRange,
  });
  const setRecencyDays = useCallback(
    (days: number | undefined) => {
      setReportedRecency({
        storageKey: expansionStorageKey,
        days,
      });
    },
    [expansionStorageKey]
  );
  const [scrollContainer, setScrollContainer] = useState<HTMLElement | null>(
    null
  );
  const [keysetState, reportKeysetState] = useReportedDocumentsKeysetState();

  const listParams = useMemo<FindDocumentsOptions>(
    () => ({
      types: DOCUMENTS_INDEX_TYPES,
      ...(recencyDays === undefined ? {} : { recencyDays }),
    }),
    [recencyDays]
  );
  const { sortBy, sortDir } = useSortParams<SortKey>({
    validColumns: SORT_KEYS,
    defaultColumn: SortKey.StackRank,
    defaultDirection: "asc",
    linkAliases: ARTIFACT_LIST_SORT_LINK_ALIASES,
    rememberedKey: DOCUMENTS_INDEX_SORT_KEY,
    route: ARTIFACT_LIST_DOCUMENTS_VIEW.route,
  });
  const paging = useDocumentsIndexPaging({
    identity: {
      viewKey: expansionStorageKey,
      sortBy,
      sortDir,
      recencyDays,
    },
    remembered,
    scrollContainer,
  });
  const isPagedReadEnabled =
    isDateRangeReady &&
    paging.isPageSizeReady &&
    keysetState !== undefined &&
    (!keysetState.filters.mineOnly || keysetState.currentUserId.length > 0);
  const keysetRead = useDocumentsUniversalKeysetRead({
    enabled: isPagedReadEnabled,
    keysetState,
    listParams,
    pageSize: paging.pageSize,
  });
  const listIdentity = usePagedListIdentity();
  const updateDocument = useUpdateDocument();
  const { users: orgUsers, isLoading: teamMembersLoading } =
    useOrgUsersPopoverQuery();

  const editHandlers: RowEditHandlers = useMemo(
    () => ({
      teamMembers: orgUsers,
      onUpdateAssignee: (id, assigneeId) =>
        updateDocument.mutate({
          id,
          assigneeId,
          surface: ArtifactStatusEditSurface.InlineCell,
        }),
      onUpdatePriority: (id, priority: Priority | null) =>
        updateDocument.mutate({
          id,
          priority,
          surface: ArtifactStatusEditSurface.InlineCell,
        }),
      onUpdateStatus: (id, status, surface) =>
        updateDocument.mutate({
          id,
          status,
          surface,
        }),
    }),
    [orgUsers, updateDocument.mutate]
  );

  const isReadUndecided = !isPagedReadEnabled;
  const read = keysetRead.read;
  const pagedProps = documentsKeysetArtifactListProps({
    identity: listIdentity,
    loadingLabel: artifactListLoadingLabel("documents"),
    onKeysetStateChange: reportKeysetState,
    read: keysetRead,
    restoreKey: scrollKey,
  });
  const summaryListQuery = {
    scope: keysetRead.request.scope,
    expression: keysetRead.request.expression,
  };

  if (!isDateRangeReady) {
    return <PagedListLoading label={artifactListLoadingLabel("documents")} />;
  }

  return (
    <ArtifactList
      {...read}
      {...pagedProps}
      editHandlers={editHandlers}
      isFetching={read.isFetching || isReadUndecided}
      isLoading={read.isLoading || isReadUndecided}
      isSummaryUnsettled={isReadUndecided || read.isLoading}
      legacyPageSizeKey={legacyPageSizeKey}
      nestedRows={nestedRows}
      onRecencyDaysChange={setRecencyDays}
      onRequestCreate={onRequestCreate ?? undefined}
      rememberedViewKey={DOCUMENTS_INDEX_STORAGE_KEY}
      renderBulkActions={(documents, onClear, onRetain) => (
        <DocumentsListBulkActions
          documents={documents}
          onClear={onClear}
          onRetain={onRetain}
          users={orgUsers}
        />
      )}
      scrollContainer={scrollContainer}
      scrollRestoreKey={scrollKey}
      searchParams={listParams}
      setScrollContainer={setScrollContainer}
      sortPersistenceKey={DOCUMENTS_INDEX_SORT_KEY}
      storageKey={expansionStorageKey}
      summaryListQuery={summaryListQuery}
      teamMembersLoading={teamMembersLoading}
    />
  );
}

export const DOCUMENTS_INDEX_TYPES: readonly DocumentType[] = [
  DocumentType.Prd,
  DocumentType.ImplementationPlan,
  DocumentType.Doc,
];

function recencyDaysForRange(range: string): number | undefined {
  const known =
    DATE_RANGES.find((candidate) => candidate === range) ??
    DOCUMENTS_DEFAULT_DATE_RANGE;
  return dateRangeToLookbackDays(known) ?? undefined;
}

type ReportedRecency = {
  storageKey: string | null;
  days: number | undefined;
};

function documentsIndexRecencyDays({
  reportedRecency,
  storageKey,
  rememberedRange,
}: {
  reportedRecency: ReportedRecency | null;
  storageKey: string | null;
  rememberedRange: string;
}): number | undefined {
  if (reportedRecency !== null && reportedRecency.storageKey === storageKey) {
    return reportedRecency.days;
  }
  return recencyDaysForRange(rememberedRange);
}
