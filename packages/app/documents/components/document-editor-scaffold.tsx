"use client";

import {
  useCommentLinkRailReveal,
  useDocumentCommentsRail,
} from "@repo/app/documents/components/comments/use-document-comments-rail";
import { DocumentDetailHeader } from "@repo/app/documents/components/document-detail-header";
import { DocumentEditorDetails } from "@repo/app/documents/components/document-editor-details";
import { useDocumentHostDeleteRedirectPath } from "@repo/app/documents/components/document-host-context";
import { DocumentShellCollaborators } from "@repo/app/documents/components/document-shell-collaborators";
import { MoveEntityDialog } from "@repo/app/documents/components/move-entity-dialog";
import { useAnchorRevealWhenEditorReady } from "@repo/app/documents/hooks/use-anchor-reveal-when-editor-ready";
import { useDocumentActions } from "@repo/app/documents/hooks/use-document-actions";
import { useDocumentComponentsTab } from "@repo/app/documents/hooks/use-document-components-tab";
import { useDocumentContent } from "@repo/app/documents/hooks/use-document-content";
import { useDocumentMetadata } from "@repo/app/documents/hooks/use-document-metadata";
import { useDocumentVersionSignals } from "@repo/app/documents/hooks/use-document-version-signals";
import { useEditorChrome } from "@repo/app/documents/hooks/use-editor-chrome";
import { useEditorSession } from "@repo/app/documents/hooks/use-editor-session";
import { useInlineEditMode } from "@repo/app/documents/hooks/use-inline-edit-mode";
import { useRemoteVersionPublished } from "@repo/app/documents/hooks/use-remote-version-published";
import { ArtifactDetailShell } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-shell";
import { ArtifactPlainPanel } from "@repo/app/shared/components/artifact-detail-shell/artifact-plain-panel";
import { ArtifactTab } from "@repo/app/shared/components/artifact-detail-shell/artifact-tab";
import { useArtifactDetailTabRoute } from "@repo/app/shared/components/artifact-detail-shell/use-artifact-detail-tab-route";
import { DeleteConfirmationDialog } from "@repo/app/shared/components/delete-confirmation-dialog";
import { DETAILS_TAB_DOCUMENT_DETAILS_TITLE } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { readArtifactCommentThreadId } from "@repo/app/shared/lib/artifact-comment-href";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { useCurrentUser } from "@repo/app/users/hooks/use-users";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useCallback, useMemo } from "react";
import { DocumentArtifactCanvas } from "./document-artifact-canvas";
import { DocumentComponentsTab } from "./document-components-tab";
import { DocumentEditorRooms } from "./document-editor-rooms";
import { resolveActiveRoomId } from "./document-editor-scaffold-helpers";
import type {
  DocumentEditorScaffoldProps,
  ScaffoldSlotContext,
} from "./document-editor-scaffold-types";
import { DocumentSessionsTab } from "./document-sessions-tab";
import { DocumentShellActivity } from "./document-shell-activity";
import { DocumentShellDetails } from "./document-shell-details";

export function DocumentEditorScaffold({
  document,
  currentVersion,
  onVersionChange,
  deleteDialogTitle,
  moveDialogTeamId,
  focusBodyWhenEmpty = false,
  emptyContentPlaceholder = "Add description...",
  artifactCanvas,
  breadcrumbRoot,
}: Readonly<DocumentEditorScaffoldProps>) {
  const {
    data: currentUser,
    isLoading: isUserLoading,
    isError: isUserError,
  } = useCurrentUser();
  const editorContextFailed = isUserError && !currentUser;
  const editorContextSettled = !(isUserLoading || editorContextFailed);
  const componentsTab = useDocumentComponentsTab(document);
  const routeConfig = useMemo(
    () => ({ tabs: componentsTab.tabs }),
    [componentsTab.tabs]
  );
  const route = useArtifactDetailTabRoute(routeConfig);
  const searchParams = useSearchParamsValue();
  const commentThreadId =
    readArtifactCommentThreadId(searchParams) ??
    searchParams.get("thread") ??
    undefined;
  const session = useEditorSession({
    artifact: document,
    currentVersion,
    readinessArmed: editorContextSettled,
  });
  const { acknowledgeVersion, handleRemoteVersionPublished } =
    useRemoteVersionPublished({
      document,
      currentVersion,
      onVersionChange,
    });
  useDocumentVersionSignals({
    document,
    onRemoteVersionPublished: handleRemoteVersionPublished,
  });
  const activeRoomId = resolveActiveRoomId({
    documentRoomId: session.documentRoomId,
    isUserLoading,
    hasCurrentUser: Boolean(currentUser),
  });
  const editorUsesRoomContent =
    session.editorUsesRoomContent && Boolean(activeRoomId);
  const contentController = useDocumentContent({
    artifact: document,
    isLatestVersion: currentVersion === document.latestVersion,
    onVersionCreated: (updated) => {
      acknowledgeVersion(updated.version.version);
      onVersionChange(updated.version.version);
    },
  });
  const metadata = useDocumentMetadata({ artifact: document });

  const hostDeleteRedirectPath = useDocumentHostDeleteRedirectPath();
  const buildOrgPath = useOrgPath();
  const actions = useDocumentActions({
    artifact: document,
    redirectPath: hostDeleteRedirectPath ?? buildOrgPath("/documents"),
  });
  const isLatestVersion = currentVersion === document.latestVersion;
  const isContentEmpty = (document.version.content ?? "").trim().length === 0;
  const editMode = useInlineEditMode({
    readOnly: session.isViewingHistorical,
    editor: session.editor,
    isEditorReady: session.isEditorReady,
    focusOnOpen: focusBodyWhenEmpty && isLatestVersion && isContentEmpty,
  });
  const chrome = useEditorChrome();

  const isPending =
    contentController.isSaving || metadata.isUpdating || actions.isDeleting;

  const revealAnchor = useAnchorRevealWhenEditorReady(session.isEditorReady);
  const revealInEditor = useCallback(
    (reveal: () => void) => {
      if (route.activeTab === ArtifactDetailTab.Artifact) {
        revealAnchor(reveal);
        return;
      }
      route.selectTabThenReveal(ArtifactDetailTab.Artifact, () => {
        revealAnchor(reveal);
      });
    },
    [route.activeTab, route.selectTabThenReveal, revealAnchor]
  );
  const unifiedRail = useDocumentCommentsRail({
    activeTab: route.activeTab,
    commentThreadId,
    currentVersion,
    document,
    selectTabThenReveal: route.selectTabThenReveal,
  });
  useCommentLinkRailReveal({
    activeTab: route.activeTab,
    commentThreadId,
    reveal: unifiedRail.revealOnTab,
  });
  const ctx: ScaffoldSlotContext = {
    document,
    session,
    contentController,
    metadata,
    actions,
    editMode,
    chrome,
    isDetailsActive: route.activeTab === ArtifactDetailTab.Details,
    currentVersion,
  };

  const roomBody = (
    <ArtifactDetailShell
      activeTab={route.activeTab}
      comments={unifiedRail.pane}
      headerEnd={<DocumentShellCollaborators documentId={document.id} />}
      keepMountedTabs={[ArtifactDetailTab.Artifact, ArtifactDetailTab.Details]}
      key={document.id}
      onActivePanelReady={route.onActivePanelReady}
      onActiveTabChange={route.setActiveTab}
      panels={{
        [ArtifactDetailTab.Artifact]: (
          <ArtifactTab
            canvas={
              <DocumentArtifactCanvas
                active={route.activeTab === ArtifactDetailTab.Artifact}
                artifactCanvas={artifactCanvas}
                ctx={ctx}
                editorContextFailed={editorContextFailed}
                editorContextSettled={editorContextSettled}
                editorUsesRoomContent={editorUsesRoomContent}
                emptyContentPlaceholder={emptyContentPlaceholder}
                isPending={isPending}
                onShowActivity={() =>
                  route.setActiveTab(ArtifactDetailTab.Activity)
                }
                onVersionChange={onVersionChange}
              />
            }
          />
        ),
        [ArtifactDetailTab.Sessions]: (
          <DocumentSessionsTab
            document={document}
            timelineComments={unifiedRail.sessionsTimeline}
          />
        ),
        [ArtifactDetailTab.Details]: (
          <ArtifactPlainPanel label={DETAILS_TAB_DOCUMENT_DETAILS_TITLE}>
            <DocumentEditorDetails>
              <DocumentShellDetails
                active={ctx.isDetailsActive}
                document={document}
                key={document.id}
                linksRead={artifactCanvas?.linksRead}
                metadata={metadata}
              />
            </DocumentEditorDetails>
          </ArtifactPlainPanel>
        ),
        [ArtifactDetailTab.Activity]: (
          <DocumentShellActivity document={document} />
        ),
        [ArtifactDetailTab.Components]: (
          <DocumentComponentsTab components={componentsTab.components} />
        ),
      }}
      tabs={componentsTab.tabs}
    />
  );

  return (
    <>
      <DocumentDetailHeader
        breadcrumbRoot={breadcrumbRoot}
        commentsToggle={unifiedRail.toggle}
        document={document}
        isViewingHistorical={session.isViewingHistorical}
        onCopyMarkdown={actions.handleCopy}
        onDelete={chrome.openDeleteDialog}
        onExportMarkdown={actions.handleDownload}
        onMoveToProject={chrome.openMoveDialog}
        onRestoreVersion={contentController.restoreVersion}
      />

      <DocumentEditorRooms
        readOnly={session.isViewingHistorical}
        roomId={activeRoomId}
        unifiedComments={{
          documentId: document.id,
          latestVersion: document.latestVersion,
          onShowComments: unifiedRail.showComments,
          organizationId: document.organizationId,
          permalinkThreadId: commentThreadId,
          revealInEditor,
        }}
      >
        {roomBody}
      </DocumentEditorRooms>
      {unifiedRail.sessionsSources}

      <DeleteConfirmationDialog
        isPending={isPending}
        itemName={document.title}
        onConfirm={actions.handleDelete}
        onOpenChange={chrome.setShowDeleteDialog}
        open={chrome.showDeleteDialog}
        title={deleteDialogTitle}
      />

      <MoveEntityDialog
        entity={{ id: document.id, projectId: document.projectId }}
        onOpenChange={chrome.setShowMoveDialog}
        open={chrome.showMoveDialog}
        teamId={moveDialogTeamId ?? undefined}
      />
    </>
  );
}
