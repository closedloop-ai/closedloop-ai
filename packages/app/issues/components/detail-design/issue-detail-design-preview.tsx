// gardener-support: test and story data, not shipped
"use client";

import {
  ACTIVITY_FIXTURE_NOW,
  newestFirst,
} from "@repo/app/documents/components/artifact-activity/activity-catalog.fixtures";
import {
  ARTIFACT_EDIT_BAR_LABEL,
  ArtifactCanvasToolbar,
} from "@repo/app/documents/components/artifact-canvas-toolbar";
import {
  DocumentDesignActivityPanel,
  DocumentDesignDetailsPanel,
  DocumentDesignSessionsPanel,
  type DocumentDesignTab,
  type DocumentDetailPageHeaderParts,
  DocumentFamilyDetailDesignShell,
} from "@repo/app/documents/components/detail-design/document-detail-design-shell";
import { DocumentRichTextToolbar } from "@repo/app/documents/components/document-rich-text-toolbar";
import { ArtifactCanvasPanel } from "@repo/app/shared/components/artifact-detail-shell/artifact-canvas-panel";
import type { GenericCommentRecord } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-comments-rail";
import { issueDetailsTabConfig } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-fixtures";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { Chip } from "@repo/design-system/components/ui/chip";
import { type ReactNode, useState } from "react";
import {
  IssueActivitySummarySection,
  IssueBranchSection,
  IssueCanvasRegion,
  IssueCanvasSection,
  IssueSubIssuesSection,
} from "../detail-v2/issue-canvas-sections";
import { IssueCard, selectedIssueBodyQuote } from "../issue-card/issue-card";
import { IssueStatusStrip } from "../status-strip/issue-status-strip";
import {
  ISSUE_DESIGN_ARTIFACT,
  ISSUE_DESIGN_SCENARIOS,
  ISSUE_DESIGN_STATUS_STRIP,
  type IssueDesignScenario,
  IssueDesignState,
  issueCommentHighlights,
  issueDesignHistory,
} from "./issue-detail-design-fixtures";

export const ISSUE_EDIT_BAR_LABEL = ARTIFACT_EDIT_BAR_LABEL;

export function IssueDetailDesignPreview({
  initialEditing = false,
  initialTab = ArtifactDetailTab.Artifact,
  pageHeader,
  state = IssueDesignState.Default,
}: Readonly<{
  initialEditing?: boolean;
  initialTab?: DocumentDesignTab;
  pageHeader?: (parts: DocumentDetailPageHeaderParts) => ReactNode;
  state?: IssueDesignState;
}>) {
  const scenario = ISSUE_DESIGN_SCENARIOS[state];
  return (
    <DocumentFamilyDetailDesignShell
      artifact={ISSUE_DESIGN_ARTIFACT}
      comments={scenario.comments}
      initialTab={initialTab}
      key={state}
      pageHeader={pageHeader}
      panels={({ comments, showTab }) => ({
        [ArtifactDetailTab.Artifact]: (
          <IssueArtifactPanel
            comments={comments}
            initialEditing={initialEditing}
            onShowActivity={() => showTab(ArtifactDetailTab.Activity)}
            scenario={scenario}
          />
        ),
        [ArtifactDetailTab.Sessions]: <IssueSessionsDesignPanel />,
        [ArtifactDetailTab.Details]: <IssueDetailsDesignPanel />,
        [ArtifactDetailTab.Activity]: (
          <IssueActivityDesignPanel scenario={scenario} />
        ),
      })}
      quoteSelection={selectedIssueBodyQuote}
    />
  );
}

export function IssueDesignToolbar({
  editing = false,
  scenario = ISSUE_DESIGN_SCENARIOS[IssueDesignState.Default],
}: Readonly<{
  editing?: boolean;
  scenario?: IssueDesignScenario;
}>) {
  const strip = ISSUE_DESIGN_STATUS_STRIP;
  return (
    <ArtifactCanvasToolbar
      edgeToEdge
      editBar={
        editing ? (
          <DocumentRichTextToolbar
            className="border-0 bg-transparent p-0"
            editor={null}
            onPasteMarkdown={() => undefined}
          />
        ) : null
      }
      label={IssueCanvasRegion.Toolbar}
      left={
        <IssueStatusStrip
          dueDate={strip.dueDate}
          issueId={ISSUE_DESIGN_ARTIFACT.id}
          metadata={{
            ...strip.metadata,
            assignee: scenario.owner,
            status: scenario.status,
          }}
        />
      }
    />
  );
}

export function IssueArtifactPanel({
  comments,
  initialEditing = false,
  onShowActivity,
  scenario = ISSUE_DESIGN_SCENARIOS[IssueDesignState.Default],
}: Readonly<{
  comments?: readonly GenericCommentRecord[];
  initialEditing?: boolean;
  onShowActivity: () => void;
  scenario?: IssueDesignScenario;
}>) {
  const [editing, setEditing] = useState(initialEditing);
  return (
    <ArtifactCanvasPanel label="Issue">
      <IssueDesignToolbar editing={editing} scenario={scenario} />
      <div className="space-y-8 pt-6">
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: click-to-edit wrapper of this design preview */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: see above */}
        {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: see above */}
        <div
          className={editing ? undefined : "cursor-text"}
          onClick={() => setEditing(true)}
        >
          <IssueCard
            body={scenario.body}
            highlights={issueCommentHighlights(comments ?? scenario.comments)}
            parent={scenario.parent}
            sync={scenario.sync}
            title={ISSUE_DESIGN_ARTIFACT.title}
          />
        </div>
        <IssueSubIssuesSection rows={scenario.subIssues} />
        <IssueBranchSection branches={scenario.branches} />
        {scenario.otherLinks ? (
          <IssueCanvasSection title="Other links">
            <div className="space-y-2 rounded-lg border border-dashed p-4">
              <Chip size="sm" variant="muted">
                Future state
              </Chip>
              <ul className="space-y-1 font-mono text-muted-foreground text-xs">
                {scenario.otherLinks.map((url) => (
                  <li key={url}>{url}</li>
                ))}
              </ul>
            </div>
          </IssueCanvasSection>
        ) : null}
        <IssueActivitySummarySection
          now={ACTIVITY_FIXTURE_NOW}
          onShowActivity={onShowActivity}
          rows={issueDesignHistory(scenario.status)}
        />
      </div>
    </ArtifactCanvasPanel>
  );
}

export function IssueSessionsDesignPanel() {
  return <DocumentDesignSessionsPanel />;
}

export function IssueDetailsDesignPanel() {
  return (
    <DocumentDesignDetailsPanel
      config={(host) => issueDetailsTabConfig(host, ISSUE_DESIGN_ARTIFACT)}
      label="Issue details"
    />
  );
}

export function IssueActivityDesignPanel({
  scenario = ISSUE_DESIGN_SCENARIOS[IssueDesignState.Default],
}: Readonly<{ scenario?: IssueDesignScenario }>) {
  return (
    <DocumentDesignActivityPanel
      label="Issue activity"
      rows={newestFirst(issueDesignHistory(scenario.status))}
    />
  );
}
