"use client";

import { storedCalendarDay } from "@repo/api/src/constants";
import { DocumentType } from "@repo/api/src/types/document";
import {
  ToolbarField,
  ToolbarSlug,
} from "@repo/app/documents/components/artifact-canvas-toolbar";
import {
  DocumentMetadataBar,
  type DocumentMetadataBarView,
} from "@repo/app/documents/components/document-metadata-bar";
import { formatCalendarDate } from "@repo/app/documents/components/feed-sidebar/sources/activity-snapshot";
import { ArtifactTypeIcons } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-icons";
import { CalendarIcon } from "lucide-react";
import type { ReactNode } from "react";

export function IssueStatusStrip({
  dueDate,
  dueDateEditor,
  issueId,
  metadata,
  slug,
}: Readonly<{
  dueDate?: Date | null;
  dueDateEditor?: ReactNode;
  issueId: string;
  metadata: DocumentMetadataBarView;
  slug?: string;
}>) {
  const due = dueDate ? formatCalendarDate(storedCalendarDay(dueDate)) : null;
  return (
    <DocumentMetadataBar
      className="py-0"
      documentId={issueId}
      documentType={DocumentType.Feature}
      leading={
        slug ? <ToolbarSlug icon={ArtifactTypeIcons.Issue} slug={slug} /> : null
      }
      metadata={metadata}
    >
      {dueDateEditor ? (
        <ToolbarField>
          <CalendarIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
          {dueDateEditor}
        </ToolbarField>
      ) : null}
      {!dueDateEditor && due ? (
        <ToolbarField>
          <CalendarIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
          <span className="text-muted-foreground">Due date</span>
          <span>{due}</span>
        </ToolbarField>
      ) : null}
    </DocumentMetadataBar>
  );
}
