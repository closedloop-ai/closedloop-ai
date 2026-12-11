import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";

export type DataLineKind = "sync" | "local";

export type DataLine = {
  label: string;
  kind: DataLineKind;
};

export const SYNC_CONSENT_HEADING = "Choose what syncs to the cloud";

export const SYNC_CONSENT_DESCRIPTION =
  "Get more insight into your sessions, invite teammates, and compare how AI is used across the team. You control exactly what leaves this device and can change it anytime.";

export const SYNC_LEVEL_GROUP_LABEL = "Sync level";

export function dataLineEgressLabel(kind: DataLineKind): string {
  return kind === "sync" ? "syncs to cloud" : "stays on this device";
}

export type DataSyncLevelCopy = {
  title: string;
  description: string;
  badgeLabel: string;
  dataLines: readonly DataLine[];
  caveat?: string;
};

export const DATA_SYNC_LEVEL_COPY: Record<DataSyncLevel, DataSyncLevelCopy> = {
  [DataSyncLevel.Off]: {
    title: "Off",
    description: "Nothing leaves this device.",
    badgeLabel: "Off",
    dataLines: [
      { label: "Session shape, timing & cost", kind: "local" },
      { label: "Tool-call activity (names & counts)", kind: "local" },
      { label: "Tool inputs & file contents", kind: "local" },
      { label: "Prompts & completions", kind: "local" },
    ],
    caveat:
      "You won't be able to sync across machines or compare with your team.",
  },
  [DataSyncLevel.Metadata]: {
    title: "Metadata only",
    description: "Cloud insights without your prompts or files.",
    badgeLabel: "Metadata only",
    dataLines: [
      { label: "Session shape, timing & cost", kind: "sync" },
      { label: "Tool-call activity (names & counts)", kind: "sync" },
      { label: "Tool inputs & file contents", kind: "local" },
      { label: "Prompts & completions", kind: "local" },
    ],
  },
  [DataSyncLevel.Redacted]: {
    title: "Redacted sessions",
    description: "Cloud insights without your prompts or files.",
    badgeLabel: "Redacted",
    dataLines: [
      { label: "Session shape, timing & cost", kind: "sync" },
      { label: "Tool-call activity (names & counts)", kind: "sync" },
      { label: "Tool inputs & file contents", kind: "local" },
      { label: "Prompts & completions", kind: "local" },
    ],
    caveat:
      "Redaction is coming soon. Until it ships, this behaves exactly like Metadata only, and no session content leaves this device.",
  },
  [DataSyncLevel.Full]: {
    title: "Full transcripts",
    description: "The richest insights, replays, and team comparisons.",
    badgeLabel: "Full transcripts",
    dataLines: [
      { label: "Session shape, timing & cost", kind: "sync" },
      { label: "Tool-call activity (names & counts)", kind: "sync" },
      { label: "Tool inputs & file contents", kind: "sync" },
      { label: "Prompts & completions", kind: "sync" },
    ],
    caveat:
      "Transcripts, prompts, and file contents sync to the cloud for complete analysis.",
  },
};

export function findDataSyncLevelCopy(level: DataSyncLevel): DataSyncLevelCopy {
  const copy = DATA_SYNC_LEVEL_COPY[level];
  if (!copy) {
    throw new Error(`Unknown data sync level: ${level}`);
  }
  return copy;
}
