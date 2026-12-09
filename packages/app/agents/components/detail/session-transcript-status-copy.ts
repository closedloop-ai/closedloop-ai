import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import {
  CloudOffIcon,
  CloudUploadIcon,
  type LucideIcon,
  PauseCircleIcon,
} from "lucide-react";

export const UNKNOWN_HARNESS = "unknown";

export const TRANSCRIPT_NEVER_EXPECTED_TITLE =
  "Transcript stays on this machine";

export const TRANSCRIPT_NEVER_EXPECTED_DESCRIPTION =
  "The source machine's data sync level, not a stalled upload, is why. Switch that machine to Full transcripts in Settings > Data & Sync to upload the transcripts it still has, including this one.";

const PERMANENT_UNAVAILABLE_DESCRIPTIONS: Record<TranscriptSkipReason, string> =
  {
    [TranscriptSkipReason.TooLarge]:
      "This transcript is over the automatic archive size limit. Sync it from the machine where the session ran to view it here.",
    [TranscriptSkipReason.SourceGone]:
      "This session’s local transcript was removed before it could be archived, so it can’t be shown here.",
    [TranscriptSkipReason.RetriesExhausted]:
      "This transcript couldn’t be uploaded after repeated attempts, so it can’t be shown here. It may still be on the machine where the session ran.",
    [TranscriptSkipReason.MaterializedSourceUnavailable]:
      "This transcript’s source wasn’t ready when it was last archived. It should appear here after the next sync from the machine where the session ran.",
    [TranscriptSkipReason.EnvironmentUnavailable]:
      "The machine stopped trying because this workspace’s transcript archive isn’t available. It resumes automatically once that’s restored.",
  };

const HARNESS_DISPLAY_NAMES: Record<string, string> = {
  claude: "Claude",
  codex: "Codex",
  cursor: "Cursor",
  copilot: "Copilot",
  opencode: "OpenCode",
  grok: "Grok",
};

export function permanentUnavailableDescription(
  reason: TranscriptSkipReason | null
): string {
  if (reason === null) {
    return "This transcript was not archived and can’t be shown here. It remains on the machine where the session ran.";
  }
  return PERMANENT_UNAVAILABLE_DESCRIPTIONS[reason];
}

const TERMINAL_UNAVAILABLE_TITLES: Record<TranscriptSkipReason, string> = {
  [TranscriptSkipReason.TooLarge]: "Transcript not archived",
  [TranscriptSkipReason.SourceGone]: "Transcript not archived",
  [TranscriptSkipReason.RetriesExhausted]: "Transcript not archived",
  [TranscriptSkipReason.MaterializedSourceUnavailable]:
    "Transcript still syncing",
  [TranscriptSkipReason.EnvironmentUnavailable]: "Transcript upload paused",
};

const TERMINAL_UNAVAILABLE_ICONS: Record<TranscriptSkipReason, LucideIcon> = {
  [TranscriptSkipReason.TooLarge]: CloudOffIcon,
  [TranscriptSkipReason.SourceGone]: CloudOffIcon,
  [TranscriptSkipReason.RetriesExhausted]: CloudOffIcon,
  [TranscriptSkipReason.MaterializedSourceUnavailable]: CloudUploadIcon,
  [TranscriptSkipReason.EnvironmentUnavailable]: PauseCircleIcon,
};

export function terminalUnavailablePresentation(
  reason: TranscriptSkipReason | null
): {
  title: string;
  icon: LucideIcon;
  iconClassName: string;
} {
  if (reason === null) {
    return {
      title: "Transcript not archived",
      icon: CloudOffIcon,
      iconClassName: "text-muted-foreground",
    };
  }
  return {
    title: TERMINAL_UNAVAILABLE_TITLES[reason],
    icon: TERMINAL_UNAVAILABLE_ICONS[reason],
    iconClassName: "text-muted-foreground",
  };
}

export function transcriptNounForHarness(harness: string): string {
  const trimmed = harness.trim();
  if (!trimmed || trimmed.toLowerCase() === UNKNOWN_HARNESS) {
    return "transcript";
  }
  const label =
    HARNESS_DISPLAY_NAMES[trimmed.toLowerCase()] ??
    trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return `${label} transcript`;
}
