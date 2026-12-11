// gardener-support: test and story data, not shipped
"use client";

import { resolveSessionDetailDisplayStatus } from "@repo/app/agents/lib/session-detail-display-status";
import { resolveTimelineOwnerLabel } from "@repo/app/agents/lib/session-timeline-stacks";
import {
  ACTIVITY_FIXTURE_NOW,
  newestFirst,
} from "@repo/app/documents/components/artifact-activity/activity-catalog.fixtures";
import { SESSION_EXAMPLE_ROWS } from "@repo/app/documents/components/artifact-activity/activity-example-timelines.fixtures";
import { ActivityTimeline } from "@repo/app/documents/components/artifact-activity/activity-timeline";
import {
  DETAILS_DESIGN_HOST,
  DetailsPriorityEditorHost,
} from "@repo/app/documents/components/details-design/details-design-preview-host";
import { ActivityArtifactKind } from "@repo/app/documents/components/feed-sidebar/sources/activity-card";
import { ArtifactCanvasPanel } from "@repo/app/shared/components/artifact-detail-shell/artifact-canvas-panel";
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
import { sessionDetailsTabConfig } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-fixtures";
import { DetailsTabSections } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-sections";
import { getSessionSpan } from "@repo/app/shared/components/session-trace/timeline-axis";
import { SessionTrace } from "@repo/app/shared/components/session-trace/trace";
import type { SessionTraceHandle } from "@repo/app/shared/components/session-trace/trace-contract";
import { useSessionTimelineWindow } from "@repo/app/shared/components/session-trace/use-session-timeline-window";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { useDesignCommentsRail } from "@repo/app/shared/hooks/use-design-comments-rail";
import { useIsMounted } from "@repo/app/shared/hooks/use-is-mounted";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import {
  SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY,
  SESSION_TRACE_EVIDENCE_DISCLOSURE_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import { formatDuration } from "@repo/app/shared/lib/format-utils";
import { Button } from "@repo/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { useCopyToClipboard } from "@repo/design-system/hooks/use-copy-to-clipboard";
import {
  CheckIcon,
  CopyIcon,
  LinkIcon,
  MoreHorizontalIcon,
  RefreshCcwIcon,
} from "lucide-react";
import { type ReactNode, type RefObject, useId, useRef, useState } from "react";
import { SessionStatusBadge } from "../../session-status-badges";
import { buildActivityBuckets } from "../activity-bucket-synthesis";
import {
  buildActivityMarkers,
  buildLimitDotEvents,
} from "../session-activity-markers";
import { SessionActivityTimeline } from "../session-activity-timeline";
import { SESSION_ARTIFACT_TAB_LABELS } from "../session-artifact-routing";
import {
  hasSynthesizedBucketCosts,
  resolveTimelineCostDisclosure,
} from "../session-timeline-bar-labels";
import { useSessionTraceGutterActor } from "../session-trace-gutter-actor";
import { getTraceCountLabel } from "../session-trace-header";
import {
  SESSION_DESIGN_ARTIFACT,
  SESSION_DESIGN_COMMENTS,
  SESSION_DESIGN_DETAILS_INPUT,
  SESSION_DESIGN_SESSION,
} from "./session-detail-design-fixtures";

const SESSION_DESIGN_TABS = [
  ArtifactDetailTab.Sessions,
  ArtifactDetailTab.Details,
  ArtifactDetailTab.Activity,
] as const;
export type SessionDesignTab = (typeof SESSION_DESIGN_TABS)[number];

const SESSION_DESIGN_ACTIVITY_ROWS = newestFirst(SESSION_EXAMPLE_ROWS);

const session = SESSION_DESIGN_SESSION;

export type SessionDetailPageHeaderParts = {
  title: string;
  overflowMenu: ReactNode;
  status: ReactNode;
  commentsToggle: ReactNode;
};

export function SessionDetailDesignPreview({
  initialTab = ArtifactDetailTab.Sessions,
  pageHeader = SessionDetailFallbackPageHeader,
}: Readonly<{
  initialTab?: SessionDesignTab;
  pageHeader?: (parts: SessionDetailPageHeaderParts) => ReactNode;
}>) {
  const [activeTab, setActiveTab] = useState<SessionDesignTab>(initialTab);
  const [activeRow, setActiveRow] = useState<number | null>(null);
  const [loadCount, setLoadCount] = useState(0);
  const [commentsWidth, setCommentsWidth] = useState(352);
  const commentDrafts = useCommentsPaneDrafts(SESSION_DESIGN_ARTIFACT.id);
  const traceRef = useRef<SessionTraceHandle>(null);
  const [comments, setComments] = useState<GenericCommentRecord[]>(() => [
    ...SESSION_DESIGN_COMMENTS,
  ]);
  const [sessionComments, setSessionComments] = useState<
    GenericCommentRecord[]
  >([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const rail = useDesignCommentsRail(rootRef);
  const jumpTo = (row: number | null) => {
    setActiveRow(row);
    if (row !== null) {
      traceRef.current?.scrollToRow(row);
    }
  };
  const displayedStatus = sessionDesignDisplayedStatus();
  const onCanvas = activeTab === ArtifactDetailTab.Sessions;
  const railShown = onCanvas && rail.available;

  return (
    <TooltipProvider>
      <div className="flex h-full min-h-0 flex-col bg-background" ref={rootRef}>
        {pageHeader({
          commentsToggle: railShown ? (
            <ArtifactCommentsToggle
              onToggle={() => rail.setOpen((open) => !open)}
              open={rail.open}
            />
          ) : null,
          overflowMenu: <SessionOverflowMenu />,
          status: <SessionDetailStatus displayedStatus={displayedStatus} />,
          title: session.name ?? "",
        })}
        <ArtifactDetailShell
          activeTab={activeTab}
          comments={
            railShown ? (
              <ArtifactCommentsRail
                activeTab={activeTab}
                {...commentDrafts}
                artifact={SESSION_DESIGN_ARTIFACT}
                availableWidth={rail.availableWidth}
                generalComments={comments}
                onOpenChange={rail.setOpen}
                onSelectArtifactComment={(comment) =>
                  jumpTo(comment.traceRow ?? null)
                }
                onSelectSessionComment={() => undefined}
                onWidthChange={setCommentsWidth}
                open={rail.open}
                sessionComments={sessionComments}
                setGeneralComments={setComments}
                setSessionComments={setSessionComments}
                showsSessionComments={false}
                width={commentsWidth}
              />
            ) : null
          }
          headerActions={
            <Button
              onClick={() => {
                setActiveRow(null);
                setLoadCount((count) => count + 1);
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              <RefreshCcwIcon className="size-3.5" />
              Refresh
            </Button>
          }
          headerActionsTabs={SESSION_DESIGN_TABS}
          headerEnd={
            <Collaborators
              people={collaboratorsFromNames(
                SESSION_DESIGN_ARTIFACT.collaborators
              )}
            />
          }
          onActiveTabChange={setActiveTab}
          panels={{
            sessions: (
              <SessionArtifactPanel
                activeRow={activeRow}
                key={loadCount}
                onJump={jumpTo}
                traceRef={traceRef}
              />
            ),
            details: <SessionDetailsPanel />,
            activity: <SessionActivityPanel />,
          }}
          tabLabels={SESSION_ARTIFACT_TAB_LABELS}
          tabs={SESSION_DESIGN_TABS}
        />
      </div>
    </TooltipProvider>
  );
}

export function SessionOverflowMenu() {
  const [copiedId, copySessionId] = useCopyToClipboard();
  const [copiedUrl, copySessionUrl] = useCopyToClipboard();
  const IdIcon = copiedId ? CheckIcon : CopyIcon;
  const UrlIcon = copiedUrl ? CheckIcon : LinkIcon;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label="More session actions"
          size="icon-sm"
          variant="ghost"
        >
          <MoreHorizontalIcon className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          onSelect={() => {
            copySessionId(session.id).catch(() => undefined);
          }}
        >
          <IdIcon aria-hidden="true" className="size-3.5" />
          {copiedId ? "Copied session ID" : "Copy session ID"}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            copySessionUrl(globalThis.location.href).catch(() => undefined);
          }}
        >
          <UrlIcon aria-hidden="true" className="size-3.5" />
          {copiedUrl ? "Copied session URL" : "Copy session URL"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SessionArtifactPanel({
  activeRow,
  onJump,
  traceRef,
}: {
  activeRow: number | null;
  onJump: (row: number | null) => void;
  traceRef: RefObject<SessionTraceHandle | null>;
}) {
  const axis = useSessionTimelineWindow(session);
  const scrollRef = useRef<HTMLElement>(null);
  const mounted = useIsMounted();
  const synthesizedCostDisclosureEnabled = useFeatureFlagEnabledOptional(
    SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY
  );
  const evidenceDisclosureEnabled = useFeatureFlagEnabledOptional(
    SESSION_TRACE_EVIDENCE_DISCLOSURE_FEATURE_FLAG_KEY
  );
  const traceHeadingId = useId();
  const renderGutterActor = useSessionTraceGutterActor(
    (session.createdBy === undefined ? session.user : session.createdBy) ?? null
  );
  const markers = buildActivityMarkers(session, axis.window);
  const limitDotEvents = buildLimitDotEvents(session, axis.window);
  const bucketStrip = buildActivityBuckets(session, markers, axis.window);
  const disclosureInput = {
    costsSynthesized: hasSynthesizedBucketCosts(session),
    synthesized: bucketStrip.synthesized,
  };
  const timelineDisclosure = synthesizedCostDisclosureEnabled
    ? resolveTimelineCostDisclosure({
        ...disclosureInput,
        disclosureEnabled: true,
      })
    : resolveTimelineCostDisclosure({
        ...disclosureInput,
        disclosureEnabled: false,
      });
  const sourceWindow = axis.window
    ? { endMs: axis.window.endMs, startMs: axis.window.startMs }
    : null;

  return (
    <ArtifactCanvasPanel label="Session" scrollRef={scrollRef}>
      <SessionActivityTimeline
        activeRow={activeRow}
        activeRowMs={null}
        axisDurationLabel={formatDuration(axis.start, axis.end)}
        barCostsUnpublished={timelineDisclosure.barCostsUnpublished}
        buckets={bucketStrip.buckets}
        costUnmeasured={timelineDisclosure.costUnmeasured}
        isRowInReadTranscript={() => true}
        limitDotEvents={limitDotEvents}
        markers={markers}
        onJump={onJump}
        ownerLabel={resolveTimelineOwnerLabel(session)}
        sourceWindow={sourceWindow}
        span={getSessionSpan(axis)}
        summarySession={session}
      />
      <section aria-labelledby={traceHeadingId} className="mt-6">
        <div className="mt-6 mb-2 flex items-center gap-2.5">
          <h2
            className="font-semibold text-muted-foreground text-sm"
            id={traceHeadingId}
          >
            Session Trace
          </h2>
          <span className="text-muted-foreground text-xs">
            {getTraceCountLabel(session, {
              discloseEvidence: evidenceDisclosureEnabled === true,
            })}
          </span>
        </div>
        {mounted ? (
          <SessionTrace
            activeRow={activeRow}
            items={session.turnItems ?? []}
            onJump={onJump}
            ref={traceRef}
            renderGutterActor={renderGutterActor}
            scrollElementRef={scrollRef}
          />
        ) : null}
      </section>
    </ArtifactCanvasPanel>
  );
}

export function SessionDetailStatus({
  displayedStatus,
}: {
  displayedStatus: ReturnType<typeof resolveSessionDetailDisplayStatus>;
}) {
  return (
    <SessionStatusBadge artifactId={session.id} status={displayedStatus} />
  );
}

export function SessionDetailsPanel() {
  return (
    <ArtifactPlainPanel label="Session details">
      <DetailsTabSections
        config={sessionDetailsTabConfig(
          DETAILS_DESIGN_HOST,
          SESSION_DESIGN_DETAILS_INPUT
        )}
        priorityEditor={DetailsPriorityEditorHost}
      />
    </ArtifactPlainPanel>
  );
}

export function SessionActivityPanel() {
  return (
    <ArtifactPlainPanel label="Session activity">
      <ArtifactTabSection title={ACTIVITY_TIMELINE_TITLE}>
        <ActivityTimeline
          artifactKind={ActivityArtifactKind.Session}
          now={ACTIVITY_FIXTURE_NOW}
          rows={SESSION_DESIGN_ACTIVITY_ROWS}
        />
      </ArtifactTabSection>
    </ArtifactPlainPanel>
  );
}

export function sessionDesignDisplayedStatus() {
  return resolveSessionDetailDisplayStatus({
    awaitingInputSince: session.awaitingInputSince,
    endedAt: session.endedAt,
    lastActivityAt: session.lastActivityAt,
    startedAt: session.startedAt,
    status: session.status,
  });
}

function SessionDetailFallbackPageHeader({
  commentsToggle,
  overflowMenu,
  status,
  title,
}: SessionDetailPageHeaderParts) {
  return (
    <div className="flex flex-wrap items-center gap-2.5 border-b px-4 py-3">
      <h1 className="font-medium text-sm">{title}</h1>
      {overflowMenu}
      {status}
      {commentsToggle ? <div className="ml-auto">{commentsToggle}</div> : null}
    </div>
  );
}
