"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  type DocumentWithProject,
  IssueStatus,
} from "@repo/api/src/types/document";
import { ArtifactList } from "@repo/app/artifacts/components/artifact-list";
import { ArtifactListBulkActions } from "@repo/app/artifacts/components/artifact-list-bulk-actions";
import { artifactListPersistenceKey } from "@repo/app/artifacts/components/artifact-list-model";
import { DocumentsIndexPaginationFooter } from "@repo/app/documents/components/documents-index-pagination";
import { useReportedDocumentsKeysetState } from "@repo/app/documents/components/index/documents-keyset-paged-props";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import { useUpdateDocument } from "@repo/app/documents/hooks/use-documents";
import { genericArtifactStatusFromRaw } from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import {
  ARTIFACT_LIST_ISSUES_VIEW,
  useArtifactListRememberedView,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import {
  ArtifactKind,
  type GenericArtifact,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { HeaderPrimaryAction } from "@repo/app/shared/components/header-primary-action";
import { useViewStateKey } from "@repo/app/shared/hooks/use-view-state-key";
import { useOrgUsersAsPopoverUsers } from "@repo/app/users/hooks/use-org-users-as-popover-users";
import { type ReactNode, useMemo, useState } from "react";
import { useIssuesIndexRead } from "../hooks/use-issues-index-read";
import { ISSUES_V2_LIST_CONFIG } from "../lib/issues-v2-list-config";
import { IssueCreationDialog } from "./issue-creation/issue-creation-dialog";

export type IssuesIndexViewProps = {
  renderHeader?: (action: ReactNode) => ReactNode;
  nestedRows?: boolean;
};

export function IssuesIndexView({
  renderHeader,
  nestedRows,
}: IssuesIndexViewProps) {
  const storageKey = useViewStateKey(ISSUES_V2_LIST_CONFIG.viewStateKey);
  const scrollKey = useViewStateKey("issues-index-scroll");
  const remembered = useArtifactListRememberedView({
    declaration: ARTIFACT_LIST_ISSUES_VIEW,
    legacyPreferenceKey: artifactListPersistenceKey(storageKey),
    rememberedViewKey: ISSUES_V2_LIST_CONFIG.viewStateKey,
  });
  const [scrollContainer, setScrollContainer] = useState<HTMLElement | null>(
    null
  );
  const [recencyDays, setRecencyDays] = useState<number | undefined>();
  const [keysetState, reportKeysetState] = useReportedDocumentsKeysetState();
  const [filterSurfaceOpen, setFilterSurfaceOpen] = useState(false);
  const read = useIssuesIndexRead({
    filterSurfaceOpen,
    keysetState,
    onKeysetStateChange: reportKeysetState,
    recencyDays,
    remembered,
    scrollContainer,
    scrollRestoreKey: scrollKey,
    viewKey: storageKey,
  });
  const { scrollPagination } = read;
  const update = useUpdateDocument();
  const teamMembers = useOrgUsersAsPopoverUsers();
  const editHandlers = useMemo<RowEditHandlers>(
    () => ({
      teamMembers,
      onUpdateAssignee: (id, assigneeId) =>
        update.mutate({
          id,
          assigneeId,
          surface: ArtifactStatusEditSurface.InlineCell,
        }),
      onUpdatePriority: (id, priority) =>
        update.mutate({
          id,
          priority,
          surface: ArtifactStatusEditSurface.InlineCell,
        }),
      onUpdateStatus: (id, status, surface) =>
        update.mutate({
          id,
          status,
          surface,
        }),
    }),
    [teamMembers, update.mutate]
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [initialStatus, setInitialStatus] = useState<IssueStatus | undefined>();
  const [parentIssue, setParentIssue] = useState<DocumentWithProject>();
  const requestCreate = (status?: GenericArtifact["status"]) => {
    setInitialStatus(
      Object.values(IssueStatus).find(
        (raw) =>
          genericArtifactStatusFromRaw(ArtifactKind.Issue, raw) === status
      )
    );
    setParentIssue(undefined);
    setCreateOpen(true);
  };
  const action = (
    <HeaderPrimaryAction label="Add issue" onClick={() => requestCreate()} />
  );
  return (
    <>
      {renderHeader ? (
        renderHeader(action)
      ) : (
        <div className="flex justify-end px-4 py-3">{action}</div>
      )}
      <ArtifactList
        {...read.paged}
        additionalColumns={ISSUES_V2_LIST_CONFIG.additionalColumns}
        artifactKind={ArtifactKind.Issue}
        collapsePinnedLead={{
          width: ISSUES_COLLAPSED_NAME_WIDTH,
          scrollport: scrollContainer,
        }}
        creation={
          createOpen ? (
            <IssueCreationDialog
              initialDraft={{
                projectId: parentIssue?.projectId,
                status: initialStatus,
              }}
              onOpenChange={(open) => {
                setCreateOpen(open);
                if (!open) {
                  setParentIssue(undefined);
                }
              }}
              open
              parentIssue={parentIssue}
            />
          ) : null
        }
        defaultVisibleColumnIds={ISSUES_V2_LIST_CONFIG.defaultVisibleColumnIds}
        documents={read.documents}
        editHandlers={editHandlers}
        facets={read.facets}
        facetsPending={read.facetsPending}
        isError={read.isError}
        isFetching={read.isFetching}
        isLoading={read.isLoading}
        isSummaryUnsettled={read.isSummaryUnsettled}
        nestedRows={nestedRows}
        onFilterSurfaceOpenChange={setFilterSurfaceOpen}
        onKeysetStateChange={reportKeysetState}
        onRecencyDaysChange={setRecencyDays}
        onRequestCreate={requestCreate}
        onRequestSubIssue={(issue) => {
          setParentIssue(issue);
          setInitialStatus(undefined);
          setCreateOpen(true);
        }}
        pagination={
          read.pagination ? (
            <DocumentsIndexPaginationFooter pagination={read.pagination} />
          ) : undefined
        }
        refetch={read.refetch}
        rememberedViewKey={ISSUES_V2_LIST_CONFIG.viewStateKey}
        renderBulkActions={(documents, onClear, onRetain) => (
          <ArtifactListBulkActions
            documents={documents}
            issueBulkEditing
            onClear={onClear}
            onRetain={onRetain}
            users={teamMembers}
          />
        )}
        renderPagedFooter={
          scrollPagination
            ? (loadedCount, total) => (
                <DocumentsIndexPaginationFooter
                  pagination={scrollPagination(loadedCount, total)}
                />
              )
            : undefined
        }
        scrollContainer={scrollContainer}
        scrollRestoreKey={scrollKey}
        searchParams={read.summaryParams}
        setScrollContainer={setScrollContainer}
        sortPersistenceKey={ISSUES_INDEX_SORT_KEY}
        storageKey={storageKey}
        summaryListQuery={read.paged?.summaryListQuery ?? read.summaryListQuery}
      />
    </>
  );
}

const ISSUES_INDEX_SORT_KEY = "issues-index-sort";

// Daveth Oakhurst, 2026-12-01, ISS-14493 IL-20: mobile only.
const ISSUES_COLLAPSED_NAME_WIDTH = 100;
