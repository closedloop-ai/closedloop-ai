"use client";

import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import {
  CloudSyncDisclosure,
  getCloudSyncDisclosureCopy,
} from "@repo/app/agents/components/sessions/cloud-sync-state-badge";
import {
  getSessionSyncStatus,
  type SessionSyncTone,
} from "@repo/app/agents/lib/session-sync-status";
import {
  SESSION_UPLOAD_STATE_TONE,
  SessionUploadState,
} from "@repo/app/shared/lib/upload-state";
import { Button } from "@repo/design-system/components/ui/button";
import { ToneBadge } from "@repo/design-system/components/ui/primitives/status-badge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { cn } from "@repo/design-system/lib/utils";
import { type ReactNode, useEffect, useRef } from "react";

export function SessionSyncStatusBadge(
  props: SessionSyncStatusBadgeProps
): ReactNode {
  if (props.uploadState !== undefined) {
    return <SessionUploadStateBadge {...props} />;
  }
  const { session } = props;
  const verdict = resolveSessionSyncStatusVerdict(session);
  if (verdict === null) {
    return null;
  }

  const badge = (
    <ToneBadge
      className="shrink-0"
      data-testid="session-sync-status-badge"
      label={verdict.label}
      tone={verdict.tone}
    />
  );

  if (session.transcriptDisposition !== TranscriptDisposition.Syncing) {
    return badge;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>{badge}</TooltipTrigger>
      <TooltipContent>{TRANSCRIPT_SYNCING_TOOLTIP}</TooltipContent>
    </Tooltip>
  );
}

const TRANSCRIPT_SYNCING_TOOLTIP = getCloudSyncDisclosureCopy(
  CloudSyncDisclosure.TranscriptSyncing
).tooltip;

export function resolveSessionSyncStatusVerdict(
  session: Pick<
    AgentSessionListItem,
    "lastSyncedAt" | "transcriptDisposition" | "transcriptDispositionReason"
  >
): { label: string; tone: SessionSyncTone } | null {
  const syncStatus = getSessionSyncStatus(session);
  if (!(syncStatus.attention && syncStatus.dispositionLabel)) {
    return null;
  }
  return {
    label: syncStatus.dispositionLabel,
    tone: syncStatus.tone ?? "muted",
  };
}

type SessionTranscriptSyncBadgeProps = {
  session: Pick<
    AgentSessionListItem,
    "lastSyncedAt" | "transcriptDisposition" | "transcriptDispositionReason"
  >;
  uploadState?: never;
};

export type SessionUploadStateBadgeProps = {
  label: string;
  className?: string;
  session?: never;
} & (
  | {
      uploadState: Exclude<
        SessionUploadState,
        typeof SessionUploadState.Failed
      >;
    }
  | {
      uploadState: typeof SessionUploadState.Failed;
      onRetry: () => void;
      retryLabel: string;
      isRetrying?: boolean;
    }
);

export type SessionSyncStatusBadgeProps =
  | SessionTranscriptSyncBadgeProps
  | SessionUploadStateBadgeProps;

const UPLOAD_STATE_TONE: Record<SessionUploadState, SessionSyncTone> =
  SESSION_UPLOAD_STATE_TONE;

function SessionUploadStateBadge(props: SessionUploadStateBadgeProps) {
  const { uploadState, label, className } = props;
  return (
    <span
      className={cn("inline-flex shrink-0 items-center gap-2", className)}
      data-state={uploadState}
      data-testid="session-upload-state-badge"
    >
      <ToneBadge
        label={label}
        pulse={uploadState === SessionUploadState.Uploading}
        tone={UPLOAD_STATE_TONE[uploadState]}
      />
      {props.uploadState === SessionUploadState.Failed ? (
        <UploadRetryButton
          isRetrying={props.isRetrying}
          label={props.retryLabel}
          onRetry={props.onRetry}
        />
      ) : null}
    </span>
  );
}

function UploadRetryButton({
  isRetrying,
  label,
  onRetry,
}: {
  isRetrying: boolean | undefined;
  label: string;
  onRetry: () => void;
}) {
  const latched = useRef(false);
  useEffect(() => {
    if (!isRetrying) {
      latched.current = false;
    }
  }, [isRetrying]);
  const retryOnce = () => {
    if (latched.current) {
      return;
    }
    latched.current = true;
    onRetry();
  };
  return (
    <Button
      disabled={isRetrying}
      onClick={retryOnce}
      size="sm"
      type="button"
      variant="outline"
    >
      {label}
    </Button>
  );
}
