"use client";

import {
  type DisplayedSessionStatus,
  foldToDisplayedSessionStatus,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { SESSION_STATUS_LABELS } from "@repo/api/src/types/session-status-display";
import {
  CloudSyncDisclosure,
  getCloudSyncDisclosureCopy,
} from "@repo/app/agents/components/sessions/cloud-sync-state-badge";
import {
  resolveHarnessDisplayConfig,
  resolveHonestHarnessDisplayConfig,
} from "@repo/app/agents/lib/harness-labels";
import {
  SESSION_STATUS_SYNC_BADGE_TEST_ID,
  SessionSyncPresentation,
} from "@repo/app/agents/lib/session-sync-presentation";
import type {
  AgentStatus,
  Harness,
  SessionStatus,
} from "@repo/app/agents/lib/session-types";
import { ArtifactStatus as UniversalArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import {
  STATUS_PULSE_RING_FOCUS_ORIGIN_HANDLERS,
  STATUS_PULSE_RING_HOST_CLASS_NAME,
  ToneBadge,
} from "@repo/design-system/components/ui/primitives/status-badge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import type { Tone } from "@repo/design-system/components/ui/types";
import { cn } from "@repo/design-system/lib/utils";

type StatusBadgeConfig = {
  label: string;
  tone: Tone;
  pulse?: boolean;
};

const sessionStatusConfig: Record<DisplayedSessionStatus, StatusBadgeConfig> = {
  [SESSION_STATUS.ACTIVE]: {
    label: SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE],
    tone: "success",
    pulse: true,
  },
  [SESSION_STATUS.INACTIVE]: {
    label: SESSION_STATUS_LABELS[SESSION_STATUS.INACTIVE],
    tone: "muted",
  },
  [SESSION_STATUS.ERROR]: {
    label: SESSION_STATUS_LABELS[SESSION_STATUS.ERROR],
    tone: "danger",
  },
};

const agentStatusConfig: Record<AgentStatus, StatusBadgeConfig> = {
  working: { label: "Working", tone: "success", pulse: true },
  waiting: { label: "Waiting", tone: "accent", pulse: true },
  completed: { label: "Completed", tone: "muted" },
  error: { label: "Error", tone: "danger" },
  idle: { label: "Idle", tone: "default" },
};

function resolveStatusConfig(
  status: string,
  config: Record<string, StatusBadgeConfig>
): StatusBadgeConfig {
  if (status in config) {
    return config[status];
  }

  return {
    label: status.replace(/[-_]/g, " "),
    tone: "danger",
  };
}

export function SessionStatusBadge({
  artifactId,
  status,
  syncPresentation,
}: {
  artifactId?: string;
  status: SessionStatus | string;
  syncPresentation?: SessionSyncPresentation;
}) {
  const displayedStatus = foldToDisplayedSessionStatus(status);
  const config = resolveStatusConfig(displayedStatus, sessionStatusConfig);
  const syncCopy = syncPresentation
    ? SYNC_PRESENTATION_COPY[syncPresentation]
    : null;
  if (artifactId) {
    const view = sessionStatusView(artifactId, displayedStatus);
    const statusBadge = (
      <UniversalArtifactStatus
        variant={ArtifactStatusVariant.Badge}
        view={view}
      />
    );
    if (syncCopy) {
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label={`${artifactStatusLabel(view)}, ${syncCopy.ariaSuffix}`}
              className={cn(
                "inline-flex rounded-full border-0 bg-transparent p-0",
                STATUS_PULSE_RING_HOST_CLASS_NAME
              )}
              data-session-sync-state={syncPresentation}
              data-testid={SESSION_STATUS_SYNC_BADGE_TEST_ID}
              type="button"
              {...STATUS_PULSE_RING_FOCUS_ORIGIN_HANDLERS}
            >
              <span aria-hidden="true" className="flex">
                {statusBadge}
              </span>
            </button>
          </TooltipTrigger>
          <TooltipContent>{syncCopy.tooltip}</TooltipContent>
        </Tooltip>
      );
    }
    return statusBadge;
  }
  if (syncCopy) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <ToneBadge
            aria-label={`${config.label}, ${syncCopy.ariaSuffix}`}
            data-session-sync-state={syncPresentation}
            data-testid={SESSION_STATUS_SYNC_BADGE_TEST_ID}
            label={config.label}
            pulse={false}
            pulseRing
            tabIndex={0}
            tone={config.tone}
          />
        </TooltipTrigger>
        <TooltipContent>{syncCopy.tooltip}</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <ToneBadge label={config.label} pulse={config.pulse} tone={config.tone} />
  );
}

export function AgentStatusBadge({ status }: { status: AgentStatus | string }) {
  const config = resolveStatusConfig(status, agentStatusConfig);
  return (
    <ToneBadge label={config.label} pulse={config.pulse} tone={config.tone} />
  );
}

export function HarnessBadge({ harness }: { harness?: Harness | null }) {
  const honestMultiHarnessLabel = useFeatureFlagEnabledOptional(
    AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY
  );
  const config = honestMultiHarnessLabel
    ? resolveHonestHarnessDisplayConfig(harness)
    : resolveHarnessDisplayConfig(harness);

  return <ToneBadge label={config.label} tone={config.tone} />;
}

const SYNC_PRESENTATION_COPY: Record<
  SessionSyncPresentation,
  {
    tooltip: string;
    ariaSuffix: string;
  }
> = {
  [SessionSyncPresentation.Syncing]: {
    tooltip: getCloudSyncDisclosureCopy(CloudSyncDisclosure.TranscriptSyncing)
      .tooltip,
    ariaSuffix: "syncing.",
  },
};
