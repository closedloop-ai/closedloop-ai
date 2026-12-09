"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import { DocumentEditorScaffold } from "@repo/app/documents/components/document-editor-scaffold";
import { ISSUE_CANVAS_LINKS_READ } from "@repo/app/documents/hooks/use-artifact-links";
import {
  IssueV2CanvasLead,
  IssueV2CanvasParent,
  IssueV2CanvasSections,
} from "@repo/app/issues/components/detail-v2/issue-v2-canvas";
import {
  DocumentDetailSection,
  documentDetailSection,
  ISSUES_SECTION,
} from "@repo/app/issues/lib/issues-v2-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";

type IssueEditorProps = {
  document: DocumentDetail;
  currentVersion: number;
  onVersionChange: (version: number) => void;
};

export function IssueEditor({
  document,
  currentVersion,
  onVersionChange,
}: Readonly<IssueEditorProps>) {
  const feature = document;
  const section = documentDetailSection(feature.slug);
  const buildOrgPath = useOrgPath();

  return (
    <DocumentEditorScaffold
      artifactCanvas={{
        lead: (ctx, toolbar) => (
          <IssueV2CanvasLead ctx={ctx} toolbar={toolbar} />
        ),
        underTitle: (ctx) => <IssueV2CanvasParent document={ctx.document} />,
        sections: (ctx, showActivity) => (
          <IssueV2CanvasSections
            document={ctx.document}
            onShowActivity={showActivity}
          />
        ),
        linksRead: ISSUE_CANVAS_LINKS_READ,
      }}
      currentVersion={currentVersion}
      deleteDialogTitle="Issue"
      {...(section === DocumentDetailSection.Issues
        ? {
            breadcrumbRoot: {
              label: ISSUES_SECTION.label,
              href: buildOrgPath(ISSUES_SECTION.path),
            },
          }
        : {})}
      document={feature}
      moveDialogTeamId={feature.project?.teams?.[0]?.id ?? null}
      onVersionChange={onVersionChange}
    />
  );
}
