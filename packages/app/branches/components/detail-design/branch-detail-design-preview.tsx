// gardener-support: test and story data, not shipped
"use client";

import {
  ACTIVITY_FIXTURE_NOW,
  newestFirst,
} from "@repo/app/documents/components/artifact-activity/activity-catalog.fixtures";
import { BRANCH_EXAMPLE_ROWS } from "@repo/app/documents/components/artifact-activity/activity-example-timelines.fixtures";
import { ActivityTimeline } from "@repo/app/documents/components/artifact-activity/activity-timeline";
import {
  DETAILS_DESIGN_HOST,
  DetailsPriorityEditorHost,
} from "@repo/app/documents/components/details-design/details-design-preview-host";
import { ActivityArtifactKind } from "@repo/app/documents/components/feed-sidebar/sources/activity-card";
import {
  ACTIVITY_TIMELINE_TITLE,
  ArtifactPlainPanel,
  ArtifactTabSection,
} from "@repo/app/shared/components/artifact-detail-shell/artifact-plain-panel";
import { branchDetailsTabConfig } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-fixtures";
import { DetailsTabSections } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-sections";
import { SessionsTimelinePanel } from "@repo/app/shared/components/sessions-timeline/timeline-panel";
import { resolvePreferredLoc } from "@repo/app/shared/lib/sessions-timeline/preferred-loc";
import {
  designSessionsDetail,
  designSessionsTrace,
} from "@repo/app/test/fixtures/sessions-timeline/design-fixtures";
import { Chip } from "@repo/design-system/components/ui/chip";
import { FileIcon } from "lucide-react";
import { useRef } from "react";
import { BRANCH_DESIGN_DETAILS_INPUT } from "./branch-detail-design-fixtures";

const BRANCH_DESIGN_ACTIVITY_ROWS = newestFirst(BRANCH_EXAMPLE_ROWS);

export function FilesChangedStandIn({
  files,
}: {
  files: readonly { additions: number; deletions: number; path: string }[];
}) {
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  return (
    <section aria-labelledby="branch-design-files-title">
      <div className="bq-sec-head">
        <span className="bq-sec-title" id="branch-design-files-title">
          Files changed
        </span>
        <span className="bq-sec-count flex items-center gap-2 tabular-nums">
          {files.length} files
          <span className="font-mono">
            <b className="bq-add">+{additions}</b>{" "}
            <b className="bq-del">−{deletions}</b>
          </span>
        </span>
        <Chip className="ml-auto" size="sm" variant="info">
          GitHub
        </Chip>
      </div>
      <div className="bq-files">
        {files.map((file) => (
          <div className="bq-file" key={file.path}>
            <FileIcon aria-hidden className="bq-file-ic size-3.5" />
            <span className="bq-file-path font-mono">{file.path}</span>
            <span className="shrink-0 pl-2 font-mono text-xs tabular-nums">
              <b className="bq-add">+{file.additions}</b>{" "}
              <b className="bq-del">−{file.deletions}</b>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

export function BranchDetailsPanel() {
  return (
    <ArtifactPlainPanel label="Branch details">
      <DetailsTabSections
        config={branchDetailsTabConfig(
          DETAILS_DESIGN_HOST,
          BRANCH_DESIGN_DETAILS_INPUT
        )}
        priorityEditor={DetailsPriorityEditorHost}
      />
    </ArtifactPlainPanel>
  );
}

export function BranchSessionsPanel() {
  const scrollElementRef = useRef<HTMLDivElement>(null);
  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <SessionsTimelinePanel
        detail={designSessionsDetail}
        getSessionHref={designSessionHref}
        loc={resolvePreferredLoc(designSessionsDetail)}
        scrollElementRef={scrollElementRef}
        trace={{ data: designSessionsTrace, isLoading: false }}
      />
    </div>
  );
}

function designSessionHref(sessionId: string) {
  return `https://closedloop.invalid/sessions/${sessionId}`;
}

export function BranchActivityPanel() {
  return (
    <ArtifactPlainPanel label="Branch activity">
      <ArtifactTabSection title={ACTIVITY_TIMELINE_TITLE}>
        <ActivityTimeline
          artifactKind={ActivityArtifactKind.Branch}
          now={ACTIVITY_FIXTURE_NOW}
          rows={BRANCH_DESIGN_ACTIVITY_ROWS}
        />
      </ArtifactTabSection>
    </ArtifactPlainPanel>
  );
}
