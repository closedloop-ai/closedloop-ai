import { AgentSessionCloudSyncState } from "@repo/api/src/types/agent-session-cloud-sync-state-constants";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import type { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { isTranscriptUploadPaused } from "@repo/app/agents/lib/session-sync-status";
import { ToneBadge } from "@repo/design-system/components/ui/primitives/status-badge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";

export const CloudSyncDisclosure = {
  LocalOnly: "localOnly",
  TranscriptSyncing: "transcriptSyncing",
  TranscriptFailedTransient: "transcriptFailedTransient",
  TranscriptUploadPaused: "transcriptUploadPaused",
} as const;
export type CloudSyncDisclosure =
  (typeof CloudSyncDisclosure)[keyof typeof CloudSyncDisclosure];

type CloudSyncDisclosureCopy = {
  label: string;
  ariaLabel: string;
  tooltip: string;
};

const DISCLOSURE_COPY: Record<CloudSyncDisclosure, CloudSyncDisclosureCopy> = {
  [CloudSyncDisclosure.LocalOnly]: {
    label: "Local only",
    ariaLabel: "Local only, not yet synced to cloud.",
    tooltip:
      "This session is still uploading to the cloud. It syncs automatically.",
  },
  [CloudSyncDisclosure.TranscriptSyncing]: {
    label: "Transcript still syncing",
    ariaLabel:
      "Transcript still syncing, the session is in the cloud but its transcript is not yet.",
    tooltip:
      "This session is in the cloud, but its transcript is still uploading. It syncs automatically.",
  },
  [CloudSyncDisclosure.TranscriptFailedTransient]: {
    label: "Transcript sync failed",
    ariaLabel:
      "Transcript sync failed, the session is in the cloud but the last transcript upload failed and will retry.",
    tooltip:
      "This session is in the cloud, but the last transcript upload failed. It retries automatically.",
  },
  [CloudSyncDisclosure.TranscriptUploadPaused]: {
    label: "Transcript upload paused",
    ariaLabel:
      "Transcript upload paused, the session is in the cloud but its transcript archive is unavailable so the upload stopped.",
    tooltip:
      "This session is in the cloud, but its transcript archive isn't available, so the upload stopped. It resumes automatically once that's restored.",
  },
};

export type CloudSyncStateBadgeProps = {
  cloudSyncState: AgentSessionCloudSyncState | undefined;
  transcriptDisposition?: TranscriptDisposition;
  transcriptDispositionReason?: TranscriptSkipReason;
  className?: string;
};

export function CloudSyncStateBadge({
  cloudSyncState,
  transcriptDisposition,
  transcriptDispositionReason,
  className,
}: CloudSyncStateBadgeProps) {
  if (cloudSyncState !== AgentSessionCloudSyncState.Pending) {
    return null;
  }
  const copy =
    DISCLOSURE_COPY[
      resolveCloudSyncDisclosure(
        transcriptDisposition,
        transcriptDispositionReason
      )
    ];

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <ToneBadge
          aria-label={copy.ariaLabel}
          className={className}
          data-cloud-sync-state={cloudSyncState}
          data-testid="cloud-sync-state-badge"
          label={copy.label}
          tone="muted"
        />
      </TooltipTrigger>
      <TooltipContent>{copy.tooltip}</TooltipContent>
    </Tooltip>
  );
}

export function resolveCloudSyncDisclosure(
  transcriptDisposition: TranscriptDisposition | undefined,
  transcriptDispositionReason?: TranscriptSkipReason
): CloudSyncDisclosure {
  if (transcriptDisposition === undefined) {
    return CloudSyncDisclosure.LocalOnly;
  }
  if (
    isTranscriptUploadPaused(transcriptDisposition, transcriptDispositionReason)
  ) {
    return CloudSyncDisclosure.TranscriptUploadPaused;
  }
  switch (transcriptDisposition) {
    case TranscriptDisposition.Syncing:
      return CloudSyncDisclosure.TranscriptSyncing;
    case TranscriptDisposition.FailedTransient:
      return CloudSyncDisclosure.TranscriptFailedTransient;
    case TranscriptDisposition.Synced:
    case TranscriptDisposition.Stale:
    case TranscriptDisposition.FailedPermanent:
    case TranscriptDisposition.NeverExpected:
      return CloudSyncDisclosure.LocalOnly;
    default: {
      const _exhaustive: never = transcriptDisposition;
      return CloudSyncDisclosure.LocalOnly;
    }
  }
}

export function getCloudSyncDisclosureCopy(
  disclosure: CloudSyncDisclosure
): CloudSyncDisclosureCopy {
  return DISCLOSURE_COPY[disclosure];
}
