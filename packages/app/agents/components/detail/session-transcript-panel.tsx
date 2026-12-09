"use client";

import type { AgentComponentInvocationAnchor } from "@repo/api/src/types/agent-component-invocation";
import type {
  AgentSessionDetail,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import type { SessionTraceHandle } from "@repo/app/shared/components/session-trace/trace-contract";
import type { SessionTraceInlineNotice } from "@repo/app/shared/components/session-trace/trace-groups";
import { resolveTranscriptInvocationAnchorRow } from "@repo/app/shared/lib/session-trace/transcript-turn-items";
import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Progress } from "@repo/design-system/components/ui/progress";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { cn } from "@repo/design-system/lib/utils";
import {
  AlertCircleIcon,
  CloudOffIcon,
  CloudUploadIcon,
  DownloadIcon,
  Loader2Icon,
  type LucideIcon,
  MessageCircleIcon,
  RefreshCcwIcon,
} from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useState,
} from "react";
import { formatBytes } from "../../../shared/lib/format-utils";
import type { TranscriptBytesSource } from "../../data-source/transcript-bytes-transport";
import { useSessionTranscript } from "../../hooks/use-session-transcript";
import { useTranscriptLoadMore } from "../../hooks/use-transcript-load-more";
import { useTranscriptTraceItems } from "../../hooks/use-transcript-trace-items";
import type { TranscriptDownloadProgress } from "../../lib/parse-transcript";
import { MAIN_TRANSCRIPT_FILE_KEY } from "../../lib/session-transcript-href";
import { resolveSubagentCount } from "../../lib/subagent-transcripts";
import {
  buildTraceRowTranslators,
  type TraceRowTranslators,
} from "../../lib/timeline-row-space";
import {
  SessionDetailTrace,
  type SessionDetailTraceProps,
} from "./session-detail-trace";
import { useSessionTraceGutterActor } from "./session-trace-gutter-actor";
import {
  permanentUnavailableDescription,
  TRANSCRIPT_NEVER_EXPECTED_DESCRIPTION,
  TRANSCRIPT_NEVER_EXPECTED_TITLE,
  terminalUnavailablePresentation,
  transcriptNounForHarness,
} from "./session-transcript-status-copy";
import { TranscriptFileSwitcher } from "./transcript-file-switcher";
import { TranscriptForceArchiveAction } from "./transcript-force-archive-action";
import { TranscriptLoadMore } from "./transcript-load-more";

type TracePassthroughProps = Pick<
  SessionDetailTraceProps,
  | "activeRow"
  | "highlightAnchor"
  | "invocationAnchor"
  | "onJump"
  | "onSubmitTraceComment"
  | "onTraceSelectionChange"
  | "renderGutterActor"
  | "scrollElementRef"
>;

type RenderedTraceProps = TracePassthroughProps &
  Pick<SessionDetailTraceProps, "virtualize"> & {
    ref?: RefObject<SessionTraceHandle | null>;
  };

export type SessionTranscriptPanelProps = {
  session: AgentSessionDetail;
  fileKey?: string;
  buildTranscriptFileHref?: (fileKey: string) => string;
  fallbackItems?: readonly TurnItem[];
  invocationAnchor?: AgentComponentInvocationAnchor | null;
  onInvocationAnchorResolved?: (row: number) => void;
  onTraceRowTranslatorChange?: (translators: TraceRowTranslators) => void;
  transcriptNeverExpected?: boolean;
  traceRef?: RefObject<SessionTraceHandle | null>;
} & TracePassthroughProps;

export const RenderedTraceSource = {
  None: "none",
  Projection: "projection",
  Transcript: "transcript",
} as const;
export type RenderedTraceSource =
  (typeof RenderedTraceSource)[keyof typeof RenderedTraceSource];

export function SessionTranscriptPanel({
  session,
  fileKey = MAIN_TRANSCRIPT_FILE_KEY,
  buildTranscriptFileHref,
  fallbackItems,
  activeRow,
  highlightAnchor,
  onJump,
  onSubmitTraceComment,
  onTraceSelectionChange,
  invocationAnchor,
  onInvocationAnchorResolved,
  onTraceRowTranslatorChange,
  transcriptNeverExpected,
  scrollElementRef,
  traceRef,
}: SessionTranscriptPanelProps) {
  const hasTranscriptContext = Boolean(session.transcripts?.length);
  const transcript = useSessionTranscript(session.id, {
    harness: session.harness,
    externalSessionId: session.externalSessionId,
    fileKey,
    localTranscripts: session.transcripts,
    enabled: hasTranscriptContext,
  });

  const { context, projectedItems, cloudItems, humanUser, notices } =
    useTranscriptTraceItems({
      session,
      fallbackItems,
      parsedSession: transcript.session,
    });

  const traceProps: RenderedTraceProps = {
    activeRow,
    highlightAnchor,
    onJump,
    onSubmitTraceComment,
    onTraceSelectionChange,
    invocationAnchor,
    scrollElementRef,
    virtualize: Boolean(scrollElementRef),
    ref: traceRef,
  };

  const [downloadState, setDownloadState] = useState<{
    sessionId: string;
    fileKey: string;
    pending: boolean;
    failed: boolean;
  }>();
  const activeDownload =
    downloadState?.sessionId === session.id && downloadState.fileKey === fileKey
      ? downloadState
      : undefined;
  const download = () => {
    if (!transcript.saveTranscript || activeDownload?.pending) {
      return;
    }
    const attempt = {
      sessionId: session.id,
      fileKey,
      pending: true,
      failed: false,
    };
    setDownloadState(attempt);
    transcript
      .saveTranscript()
      .then(
        () =>
          setDownloadState((state) => (state === attempt ? undefined : state)),
        () =>
          setDownloadState((state) =>
            state === attempt
              ? { ...attempt, pending: false, failed: true }
              : state
          )
      )
      .catch(() => undefined);
  };
  const inlineNotices: SessionTraceInlineNotice[] = notices.map((notice) => ({
    ...notice,
    content: (
      <TranscriptNotice tone="muted">
        <span>
          Skipped because it contains a large response. Downloading the full
          transcript is recommended.
        </span>
        <Button disabled={activeDownload?.pending} onClick={download} size="sm">
          <DownloadIcon aria-hidden className="mr-2 h-4 w-4" />
          Download transcript
        </Button>
      </TranscriptNotice>
    ),
  }));
  const hasParsedTraceContent = Boolean(
    cloudItems?.length || inlineNotices.length
  );
  const hasSummaryForActiveFile = Boolean(
    session.transcripts?.some((summary) => summary.fileKey === fileKey)
  );
  const allowProjectedFallback =
    !(hasTranscriptContext && hasSummaryForActiveFile) ||
    (transcript.isLocalRead && !hasParsedTraceContent);
  const loadMore = useTranscriptLoadMore({
    session,
    fileKey,
    projectionRendered: !hasParsedTraceContent && allowProjectedFallback,
    context,
  });
  const projectedOrPagedItems = loadMore.renderedItems ?? projectedItems;
  let renderedItems: readonly TurnItem[] | undefined;
  let renderedRowSpaceItems: readonly TurnItem[] | undefined;
  if (hasParsedTraceContent) {
    renderedItems = cloudItems;
    renderedRowSpaceItems = cloudItems;
  } else if (allowProjectedFallback) {
    renderedItems = projectedOrPagedItems;
    renderedRowSpaceItems = loadMore.renderedItems ?? fallbackItems;
  }
  const renderGutterActor = useSessionTraceGutterActor(humanUser);
  const resolvedInvocationRow = useMemo(
    () =>
      resolveTranscriptInvocationAnchorRow(
        renderedItems ?? [],
        invocationAnchor
      ),
    [renderedItems, invocationAnchor]
  );
  const invocationAnchorKey = invocationAnchor
    ? JSON.stringify(invocationAnchor)
    : "";

  const sourceItems = session.turnItems;
  const allowNearestTime = fileKey === MAIN_TRANSCRIPT_FILE_KEY;
  useEffect(() => {
    if (!onTraceRowTranslatorChange) {
      return;
    }
    onTraceRowTranslatorChange(
      buildTraceRowTranslators(sourceItems ?? [], renderedRowSpaceItems ?? [], {
        allowNearestTime,
      })
    );
  }, [
    onTraceRowTranslatorChange,
    renderedRowSpaceItems,
    sourceItems,
    allowNearestTime,
  ]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: invocationAnchorKey forces re-trigger when two anchors resolve to the same coalesced row
  useEffect(() => {
    if (resolvedInvocationRow == null) {
      return;
    }
    onInvocationAnchorResolved?.(resolvedInvocationRow);
  }, [onInvocationAnchorResolved, resolvedInvocationRow, invocationAnchorKey]);
  const rendered = renderTranscriptContent({
    transcript,
    cloudItems,
    inlineNotices,
    fallbackItems: allowProjectedFallback ? projectedOrPagedItems : undefined,
    harness: session.harness,
    externalSessionId: session.externalSessionId,
    fileKey,
    traceProps: { ...traceProps, renderGutterActor },
    transcriptNeverExpected: transcriptNeverExpected === true,
  });

  return (
    <>
      <TranscriptFileSwitcher
        activeFileKey={fileKey}
        agents={session.agents}
        buildHref={buildTranscriptFileHref}
        files={session.transcripts}
        subagentCount={resolveSubagentCount(session)}
      />
      {activeDownload?.failed ? renderTranscriptFetchFailure(download) : null}
      {rendered.node}
      {rendered.source === RenderedTraceSource.Projection &&
      session.eventsTruncated ? (
        <TranscriptLoadMore control={loadMore.control} />
      ) : null}
    </>
  );
}

function renderTranscriptContent({
  transcript,
  cloudItems,
  inlineNotices,
  fallbackItems,
  harness,
  externalSessionId,
  fileKey,
  traceProps,
  transcriptNeverExpected,
}: {
  transcript: ReturnType<typeof useSessionTranscript>;
  cloudItems: TurnItem[] | undefined;
  inlineNotices: readonly SessionTraceInlineNotice[];
  fallbackItems?: readonly TurnItem[];
  harness: string;
  externalSessionId: string | undefined;
  fileKey: string;
  traceProps: RenderedTraceProps;
  transcriptNeverExpected: boolean;
}): { node: ReactNode; source: RenderedTraceSource } {
  if (cloudItems && (cloudItems.length > 0 || inlineNotices.length > 0)) {
    return {
      source: RenderedTraceSource.Transcript,
      node: (
        <>
          <CloudTraceNotice
            availability={transcript.availability}
            source={transcript.transcriptSource}
          />
          <SessionDetailTrace
            inlineNotices={inlineNotices}
            items={cloudItems}
            {...traceProps}
          />
        </>
      ),
    };
  }

  if (
    transcript.isOversized &&
    !transcript.isDeferredLoadRequested &&
    transcript.availability !== TranscriptAvailability.PermanentlyUnavailable
  ) {
    return {
      source: RenderedTraceSource.None,
      node: (
        <TranscriptStatus
          action={
            <Button onClick={transcript.loadFullTranscript} size="sm">
              <DownloadIcon className="mr-2 h-4 w-4" />
              Load full transcript
            </Button>
          }
          description={`This transcript is ${formatBytes(transcript.byteSize)}. Load it to render the full conversation.`}
          icon={DownloadIcon}
          title="Large transcript"
        />
      ),
    };
  }

  if (fallbackItems && fallbackItems.length > 0) {
    return {
      source: RenderedTraceSource.Projection,
      node: (
        <>
          <TranscriptFallbackNotice
            availability={transcript.availability}
            harness={harness}
            isUnsupportedHarness={transcript.isUnsupportedHarness}
          />
          <SessionDetailTrace items={fallbackItems} {...traceProps} />
        </>
      ),
    };
  }

  return {
    node: renderTranscriptState({
      transcript,
      harness,
      externalSessionId,
      fileKey,
      transcriptNeverExpected,
    }),
    source: RenderedTraceSource.None,
  };
}

function renderTranscriptState({
  transcript,
  harness,
  externalSessionId,
  fileKey,
  transcriptNeverExpected,
}: {
  transcript: ReturnType<typeof useSessionTranscript>;
  harness: string;
  externalSessionId: string | undefined;
  fileKey: string;
  transcriptNeverExpected: boolean;
}): ReactNode {
  if (transcript.isAccessLoading || transcript.isParsing) {
    if (
      transcript.isDownloadProgressEnabled &&
      transcript.isParsing &&
      transcript.isDeferredLoadRequested
    ) {
      return (
        <TranscriptDownloadIndicator
          onCancel={transcript.cancelLoad}
          progress={transcript.downloadProgress}
        />
      );
    }
    return <TranscriptSkeleton />;
  }

  if (
    transcript.availability === TranscriptAvailability.PermanentlyUnavailable
  ) {
    return renderPermanentlyUnavailable({
      permanentReason: transcript.mainFile?.permanentFailureReason ?? null,
      externalSessionId,
      fileKey,
      onArchived: transcript.retry,
    });
  }

  if (transcript.availability === TranscriptAvailability.UploadPending) {
    return (
      <TranscriptStatus
        description="This session's transcript is uploading. It will appear here once the upload completes."
        icon={Loader2Icon}
        iconClassName="animate-spin text-muted-foreground"
        title="Transcript still syncing"
      />
    );
  }

  if (transcript.availability === TranscriptAvailability.UploadFailed) {
    return (
      <TranscriptStatus
        action={<RetryButton onRetry={transcript.retry} />}
        description="The last upload attempt for this transcript failed. Retry to fetch the latest archived copy."
        icon={AlertCircleIcon}
        iconClassName="text-destructive"
        title="Transcript upload failed"
      />
    );
  }

  if (transcript.isUnsupportedHarness) {
    return (
      <TranscriptStatus
        description={`Cloud transcript rendering is not yet available for ${harness} sessions.`}
        icon={MessageCircleIcon}
        title="Transcript rendering unavailable"
      />
    );
  }

  if (transcript.availability === TranscriptAvailability.Missing) {
    return transcriptNeverExpected
      ? renderNeverExpectedTranscript()
      : renderMissingTranscript(harness);
  }

  if (transcript.error) {
    return transcript.errorKind === "parse" ? (
      <TranscriptStatus
        action={<RetryButton onRetry={transcript.retry} />}
        description="The archived transcript was downloaded but couldn't be parsed. This can happen for non-Claude harness transcripts. Retrying re-fetches the same copy."
        icon={AlertCircleIcon}
        iconClassName="text-destructive"
        title="Couldn't parse transcript"
      />
    ) : (
      renderTranscriptFetchFailure(transcript.retry)
    );
  }

  return (
    <EmptyState
      className="py-12"
      description="No transcript is available for this session yet."
      icon={CloudOffIcon}
      title="No transcript"
    />
  );
}

function CloudTraceNotice({
  availability,
  source,
}: {
  availability: TranscriptAvailability | undefined;
  source: TranscriptBytesSource | undefined;
}) {
  if (source === "local") {
    return (
      <TranscriptNotice tone="muted">
        Showing your local copy — the cloud transcript is unavailable right now.
      </TranscriptNotice>
    );
  }
  if (availability === TranscriptAvailability.Stale) {
    return (
      <TranscriptNotice tone="warn">
        Showing the last uploaded transcript — newer local activity has not
        synced yet.
      </TranscriptNotice>
    );
  }
  return null;
}

function TranscriptFallbackNotice({
  availability,
  harness,
  isUnsupportedHarness,
}: {
  availability: TranscriptAvailability | undefined;
  harness: string;
  isUnsupportedHarness: boolean;
}) {
  if (isUnsupportedHarness) {
    return (
      <TranscriptNotice tone="muted">
        Cloud transcript rendering is not yet available for {harness} sessions.
      </TranscriptNotice>
    );
  }
  if (availability === TranscriptAvailability.UploadFailed) {
    return (
      <TranscriptNotice tone="warn">
        The latest transcript upload failed — showing the last recorded trace.
      </TranscriptNotice>
    );
  }
  if (availability === TranscriptAvailability.UploadPending) {
    return (
      <TranscriptNotice tone="muted">
        Transcript is still syncing — showing the last recorded trace.
      </TranscriptNotice>
    );
  }
  return null;
}

function RetryButton({ onRetry }: { onRetry: () => void }) {
  return (
    <Button onClick={onRetry} size="sm" variant="outline">
      <RefreshCcwIcon className="mr-2 h-4 w-4" />
      {TRANSCRIPT_RETRY_LABEL}
    </Button>
  );
}

function TranscriptSkeleton() {
  return (
    <div aria-busy="true" className="space-y-4 py-4">
      {[0, 1, 2].map((row) => (
        <div className="space-y-2" key={row}>
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-16 w-full" />
        </div>
      ))}
    </div>
  );
}

function TranscriptDownloadIndicator({
  progress,
  onCancel,
}: {
  progress: TranscriptDownloadProgress | null;
  onCancel: () => void;
}) {
  const percent =
    progress && progress.total != null && progress.total > 0
      ? Math.min(100, Math.floor((progress.loaded / progress.total) * 100))
      : null;
  const detail = describeDownloadProgress(progress, percent);
  return (
    <div
      aria-busy="true"
      className="flex flex-col items-center justify-center gap-3 py-12 text-center"
    >
      <Loader2Icon className="h-8 w-8 animate-spin text-muted-foreground" />
      <div className="w-full max-w-sm space-y-2">
        <p className="font-medium text-sm">Downloading transcript…</p>
        {percent == null ? null : (
          <Progress aria-label="Transcript download progress" value={percent} />
        )}
        <p className="text-muted-foreground text-sm">{detail}</p>
      </div>
      <Button onClick={onCancel} size="sm" variant="outline">
        Cancel
      </Button>
    </div>
  );
}

function describeDownloadProgress(
  progress: TranscriptDownloadProgress | null,
  percent: number | null
): string {
  if (!progress) {
    return "Starting download…";
  }
  if (progress.total != null && progress.total > 0) {
    return `${formatBytes(progress.loaded)} of ${formatBytes(progress.total)} (${percent}%)`;
  }
  return `${formatBytes(progress.loaded)} downloaded`;
}

function TranscriptStatus({
  icon: Icon,
  iconClassName,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  iconClassName?: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
      <Icon className={cn("h-8 w-8 text-muted-foreground", iconClassName)} />
      <div className="space-y-1">
        <p className="font-medium text-sm">{title}</p>
        <p className="mx-auto max-w-sm text-muted-foreground text-sm">
          {description}
        </p>
      </div>
      {action}
    </div>
  );
}

function TranscriptNotice({
  children,
  tone,
}: {
  children: ReactNode;
  tone: "warn" | "muted";
}) {
  return (
    <Alert className="mb-3" variant={tone === "warn" ? "warning" : "default"}>
      <MessageCircleIcon />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

function renderPermanentlyUnavailable({
  permanentReason,
  externalSessionId,
  fileKey,
  onArchived,
}: {
  permanentReason: TranscriptSkipReason | null;
  externalSessionId: string | undefined;
  fileKey: string;
  onArchived: () => void;
}): ReactNode {
  const action =
    permanentReason === TranscriptSkipReason.TooLarge ? (
      <TranscriptForceArchiveAction
        externalSessionId={externalSessionId}
        fileKey={fileKey}
        key={`${externalSessionId ?? ""}:${fileKey}`}
        onArchived={onArchived}
      />
    ) : undefined;
  const { title, icon, iconClassName } =
    terminalUnavailablePresentation(permanentReason);
  return (
    <TranscriptStatus
      action={action}
      description={permanentUnavailableDescription(permanentReason)}
      icon={icon}
      iconClassName={iconClassName}
      title={title}
    />
  );
}

function renderNeverExpectedTranscript(): ReactNode {
  return (
    <TranscriptStatus
      description={TRANSCRIPT_NEVER_EXPECTED_DESCRIPTION}
      icon={CloudOffIcon}
      title={TRANSCRIPT_NEVER_EXPECTED_TITLE}
    />
  );
}

function renderMissingTranscript(harness: string): ReactNode {
  return (
    <TranscriptStatus
      description={`No ${transcriptNounForHarness(harness)} from this session has synced yet. It'll show up here once the source machine uploads it.`}
      icon={CloudUploadIcon}
      title="Transcript still syncing"
    />
  );
}

export const TRANSCRIPT_RETRY_LABEL = "Retry";

function renderTranscriptFetchFailure(onRetry: () => void): ReactNode {
  return (
    <TranscriptStatus
      action={<RetryButton onRetry={onRetry} />}
      description="Fetching the archived transcript failed. Retry to fetch a fresh copy."
      icon={AlertCircleIcon}
      iconClassName="text-destructive"
      title="Couldn't load transcript"
    />
  );
}
