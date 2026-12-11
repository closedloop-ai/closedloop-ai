"use client";

import { DocumentType } from "@repo/api/src/types/document";
import { ActivityBrief } from "@repo/app/documents/components/artifact-activity/activity-brief";
import {
  ActivityTimeline,
  type ActivityTimelineRow,
} from "@repo/app/documents/components/artifact-activity/activity-timeline";
import {
  LinkedArtifactGroupsTable,
  type LinkedArtifactTableRow,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-linked-artifacts-table";
import { DETAILS_UNAVAILABLE_LABEL } from "@repo/app/shared/lib/details-lock-copy";
import { type ReactNode, useId } from "react";
import {
  type LinkedWorkBranch,
  LinkedWorkCard,
} from "../linked-work/linked-work-card";

export const IssueCanvasRegion = {
  Toolbar: "Issue toolbar",
  SubIssues: "Sub-issues",
  Branch: "Branch",
  ActivitySummary: "Activity summary",
} as const;

export function IssueCanvasSection({
  children,
  label,
  title,
}: Readonly<{
  children: ReactNode;
  label?: string;
  title: string;
}>) {
  const headingId = useId();
  return (
    <section
      aria-label={label}
      aria-labelledby={label ? undefined : headingId}
      className="space-y-2"
    >
      <h3 className="font-medium text-sm" id={headingId}>
        {title}
      </h3>
      {children}
    </section>
  );
}

export function IssueSubIssuesSection({
  rows,
  unavailable = false,
}: Readonly<{
  rows: readonly LinkedArtifactTableRow[];
  unavailable?: boolean;
}>) {
  if (unavailable) {
    return (
      <IssueCanvasSection title={IssueCanvasRegion.SubIssues}>
        <IssueSectionUnavailable />
      </IssueCanvasSection>
    );
  }
  if (rows.length === 0) {
    return null;
  }
  return (
    <IssueCanvasSection title={IssueCanvasRegion.SubIssues}>
      <div className="overflow-hidden rounded-lg border [&_section]:border-y-0">
        <LinkedArtifactGroupsTable
          groups={[
            {
              key: "sub-issues",
              heading: IssueCanvasRegion.SubIssues,
              rows,
              hideHeading: true,
            },
          ]}
        />
      </div>
    </IssueCanvasSection>
  );
}

export function IssueBranchSection({
  branches,
  unavailable = false,
}: Readonly<{
  branches: readonly LinkedWorkBranch[];
  unavailable?: boolean;
}>) {
  return (
    <IssueCanvasSection
      label={IssueCanvasRegion.Branch}
      title={branches.length > 1 ? "Branches" : "Branch"}
    >
      {unavailable ? (
        <IssueSectionUnavailable />
      ) : (
        <LinkedWorkCard branches={branches} />
      )}
    </IssueCanvasSection>
  );
}

export function IssueActivitySummarySection({
  loading = false,
  now,
  onShowActivity,
  rows,
  unavailable = false,
}: Readonly<{
  loading?: boolean;
  now?: Date | number;
  onShowActivity: () => void;
  rows: readonly ActivityTimelineRow[];
  unavailable?: boolean;
}>) {
  if (!(loading || unavailable) && rows.length === 0) {
    return null;
  }
  return (
    <IssueCanvasSection title={IssueCanvasRegion.ActivitySummary}>
      {unavailable ? <IssueSectionUnavailable /> : null}
      {!unavailable && loading ? <ActivityTimeline loading rows={[]} /> : null}
      {unavailable || loading ? null : (
        <ActivityBrief
          documentType={DocumentType.Feature}
          now={now}
          onShowActivity={onShowActivity}
          rows={rows}
        />
      )}
    </IssueCanvasSection>
  );
}

function IssueSectionUnavailable() {
  return (
    <p className="py-1.5 text-muted-foreground text-sm">
      {DETAILS_UNAVAILABLE_LABEL}
    </p>
  );
}
