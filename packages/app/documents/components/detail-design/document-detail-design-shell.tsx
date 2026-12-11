// gardener-support: test and story data, not shipped
"use client";

import type { DocumentSessionsResponse } from "@repo/api/src/types/document-sessions";
import { ACTIVITY_FIXTURE_NOW } from "@repo/app/documents/components/artifact-activity/activity-catalog.fixtures";
import {
  ActivityTimeline,
  type ActivityTimelineRow,
} from "@repo/app/documents/components/artifact-activity/activity-timeline";
import {
  DETAILS_DESIGN_HOST,
  DetailsPriorityEditorHost,
} from "@repo/app/documents/components/details-design/details-design-preview-host";
import { DocumentDetailActionsMenu } from "@repo/app/documents/components/document-detail-header";
import { DocumentSessionsPanel } from "@repo/app/documents/components/document-sessions-tab";
import { ArtifactDetailShell } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-shell";
import {
  ACTIVITY_TIMELINE_TITLE,
  ArtifactPlainPanel,
  ArtifactTabSection,
} from "@repo/app/shared/components/artifact-detail-shell/artifact-plain-panel";
import {
  Collaborators,
  collaboratorsFromNames,
} from "@repo/app/shared/components/collaborators";
import { useCommentsPaneDrafts } from "@repo/app/shared/components/comments/use-comments-pane-drafts";
import {
  ArtifactCommentsRail,
  type GenericCommentRecord,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-comments-rail";
import { ArtifactCommentsToggle } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-comments-toggle";
import type { DetailsTabConfig } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { DetailsTabSections } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-sections";
import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { useDesignCommentsRail } from "@repo/app/shared/hooks/use-design-comments-rail";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import {
  designSessionsDetail,
  designSessionsTrace,
} from "@repo/app/test/fixtures/sessions-timeline/design-fixtures";
import { FavoriteButton } from "@repo/design-system/components/ui/favorite-button";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { type ReactNode, useRef, useState } from "react";
import { AddCommentButton } from "./artifact-canvas-toolbar";

export const DOCUMENT_DESIGN_TABS = [
  ArtifactDetailTab.Artifact,
  ArtifactDetailTab.Sessions,
  ArtifactDetailTab.Details,
  ArtifactDetailTab.Activity,
] as const;
export type DocumentDesignTab = (typeof DOCUMENT_DESIGN_TABS)[number];

const COMMENTS_TABS: readonly DocumentDesignTab[] = [
  ArtifactDetailTab.Artifact,
  ArtifactDetailTab.Sessions,
];

export type DocumentDetailPageHeaderParts = {
  slug: string;
  title: string;
  addComment?: ReactNode;
  commentsToggle: ReactNode;
  favorite: ReactNode;
  actionsMenu: ReactNode;
};

function noAction() {}

function DesignFavoriteButton() {
  const [isFavorite, setIsFavorite] = useState(false);
  return <FavoriteButton isFavorite={isFavorite} onToggle={setIsFavorite} />;
}

export function designHeaderActions(
  isViewingHistorical = false,
  onRestoreVersion: () => void = noAction
): Pick<DocumentDetailPageHeaderParts, "actionsMenu" | "favorite"> {
  return {
    favorite: <DesignFavoriteButton />,
    actionsMenu: (
      <DocumentDetailActionsMenu
        isViewingHistorical={isViewingHistorical}
        onCopyMarkdown={noAction}
        onDelete={noAction}
        onExportMarkdown={noAction}
        onMoveToProject={noAction}
        onRestoreVersion={onRestoreVersion}
      />
    ),
  };
}

export type DocumentDesignPanelActions = {
  comments: readonly GenericCommentRecord[];
  openComments: () => void;
  showTab: (tab: DocumentDesignTab) => void;
};

export function DocumentFamilyDetailDesignShell({
  artifact,
  comments,
  initialTab = ArtifactDetailTab.Artifact,
  pageHeader = DocumentDetailFallbackPageHeader,
  panels,
  quoteSelection,
  viewingOlderVersion = false,
  onRestoreVersion,
}: Readonly<{
  artifact: GenericArtifact;
  comments: readonly GenericCommentRecord[];
  initialTab?: DocumentDesignTab;
  pageHeader?: (parts: DocumentDetailPageHeaderParts) => ReactNode;
  panels: (
    actions: DocumentDesignPanelActions
  ) => Record<DocumentDesignTab, ReactNode>;
  quoteSelection?: (root: HTMLElement) => string | null;
  viewingOlderVersion?: boolean;
  onRestoreVersion?: () => void;
}>) {
  const [activeTab, setActiveTab] = useState<DocumentDesignTab>(initialTab);
  const [commentsWidth, setCommentsWidth] = useState(352);
  const artifactDrafts = useCommentsPaneDrafts(artifact.id);
  const sessionDrafts = useCommentsPaneDrafts(artifact.id);
  const [generalComments, setGeneralComments] = useState<
    GenericCommentRecord[]
  >(() => [...comments]);
  const [sessionComments, setSessionComments] = useState<
    GenericCommentRecord[]
  >([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const rail = useDesignCommentsRail(rootRef);
  const [draftRequest, setDraftRequest] = useState<{
    anchorPreview: string;
    commentId: string;
    nonce: number;
  } | null>(null);
  const quoteCount = useRef(0);
  const changeTab = (tab: DocumentDesignTab) => {
    setDraftRequest(null);
    setActiveTab(tab);
  };
  const commentsShown = COMMENTS_TABS.includes(activeTab);
  const addComment = () => {
    const quote =
      quoteSelection && rootRef.current
        ? quoteSelection(rootRef.current)
        : null;
    if (quote !== null) {
      quoteCount.current += 1;
      const nonce = quoteCount.current;
      setDraftRequest({
        anchorPreview: quote,
        commentId: `${artifact.id}-quote-${nonce}`,
        nonce,
      });
    }
    rail.setOpen(true);
  };
  const commentsToggle =
    commentsShown && rail.available ? (
      <ArtifactCommentsToggle
        onToggle={() => rail.setOpen((open) => !open)}
        open={rail.open}
      />
    ) : null;

  return (
    <TooltipProvider>
      <div className="flex h-full min-h-0 flex-col bg-background" ref={rootRef}>
        {pageHeader({
          addComment:
            activeTab === ArtifactDetailTab.Artifact && commentsToggle ? (
              <AddCommentButton onAddComment={addComment} />
            ) : null,
          commentsToggle,
          ...designHeaderActions(viewingOlderVersion, onRestoreVersion),
          slug: artifact.slug,
          title: artifact.title,
        })}
        <ArtifactDetailShell
          activeTab={activeTab}
          comments={
            commentsShown && rail.available ? (
              <ArtifactCommentsRail
                activeTab={activeTab}
                {...(activeTab === ArtifactDetailTab.Sessions
                  ? sessionDrafts
                  : artifactDrafts)}
                artifact={artifact}
                availableWidth={rail.availableWidth}
                draftRequest={
                  activeTab === ArtifactDetailTab.Artifact ? draftRequest : null
                }
                generalComments={generalComments}
                onOpenChange={rail.setOpen}
                onSelectSessionComment={() => undefined}
                onWidthChange={setCommentsWidth}
                open={rail.open}
                sessionComments={sessionComments}
                setGeneralComments={setGeneralComments}
                setSessionComments={setSessionComments}
                width={commentsWidth}
              />
            ) : null
          }
          headerEnd={
            <Collaborators
              people={collaboratorsFromNames(artifact.collaborators)}
            />
          }
          onActiveTabChange={changeTab}
          panels={panels({
            comments: generalComments,
            openComments: () => rail.setOpen(true),
            showTab: changeTab,
          })}
          tabs={DOCUMENT_DESIGN_TABS}
        />
      </div>
    </TooltipProvider>
  );
}

const DESIGN_SESSIONS: DocumentSessionsResponse = {
  detail: {
    id: "document-design-sessions",
    sessions: designSessionsDetail.sessions,
    mergedTrace: [],
    estimatedCostUsd: designSessionsDetail.estimatedCostUsd,
    attributedCostUsd: designSessionsDetail.estimatedCostUsd,
  },
  trace: designSessionsTrace,
};

export function DocumentDesignSessionsPanel() {
  return (
    <DocumentSessionsPanel
      data={DESIGN_SESSIONS}
      isError={false}
      isLoading={false}
      onRetry={() => undefined}
    />
  );
}

export function DocumentDesignDetailsPanel({
  config,
  label,
}: Readonly<{
  config: (host: typeof DETAILS_DESIGN_HOST) => DetailsTabConfig;
  label: string;
}>) {
  return (
    <ArtifactPlainPanel label={label}>
      <DetailsTabSections
        config={config(DETAILS_DESIGN_HOST)}
        priorityEditor={DetailsPriorityEditorHost}
      />
    </ArtifactPlainPanel>
  );
}

export function DocumentDesignActivityPanel({
  label,
  rows,
}: Readonly<{ label: string; rows: readonly ActivityTimelineRow[] }>) {
  return (
    <ArtifactPlainPanel label={label}>
      <ArtifactTabSection title={ACTIVITY_TIMELINE_TITLE}>
        <ActivityTimeline now={ACTIVITY_FIXTURE_NOW} rows={rows} />
      </ArtifactTabSection>
    </ArtifactPlainPanel>
  );
}

function DocumentDetailFallbackPageHeader({
  actionsMenu,
  addComment,
  commentsToggle,
  favorite,
  slug,
  title,
}: DocumentDetailPageHeaderParts) {
  return (
    <div className="flex items-center gap-2.5 border-b px-4 py-3">
      <span className="font-mono text-muted-foreground text-xs">{slug}</span>
      <h1 className="font-medium text-sm">{title}</h1>
      {favorite}
      {actionsMenu}
      {commentsToggle ? (
        <div className="ml-auto flex items-center gap-2">
          {addComment}
          {commentsToggle}
        </div>
      ) : null}
    </div>
  );
}
