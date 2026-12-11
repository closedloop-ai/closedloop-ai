import type { SessionProvenance } from "@repo/api/src/types/branch";
import type { Priority } from "@repo/api/src/types/common";
import type {
  ArtifactTagAvailability,
  ArtifactTagPermissions,
  TagSummary,
} from "@repo/api/src/types/tag";
import type { ReactNode } from "react";
import type { CostAvailability } from "./cost-availability";
import type { SessionRepositoryDisplay } from "./session-repository-label";
import type { SessionSyncPresentation } from "./session-sync-presentation";

export type SessionTableRow = {
  id: string;
  commentCount?: number;
  name: string;
  user?: { id?: string; name: string; avatarUrl?: string | null } | null;
  owner?: { id?: string; name: string; avatarUrl?: string | null } | null;
  rawStatus?: string | null;
  status: string;
  syncPresentation?: SessionSyncPresentation;
  tags?: TagSummary[];
  tagAvailability?: ArtifactTagAvailability;
  tagPermissions?: ArtifactTagPermissions;
  priority?: Priority | null;
  harness: string;
  branch?: string | null;
  pullRequests: {
    numberLabel: string;
    statusLabel: string;
    title: string;
    label: string;
  }[];
  pullRequestSummaryLabel: string | null;
  mergeStatusLabel: string | null;
  repo?: string | null;
  repositoryDisplay?: SessionRepositoryDisplay;
  model?: string | null;
  durationLabel: string | null;
  durationMs?: number | null;
  costLabel: string;
  costValue?: number | null;
  costTooltip?: string | null;
  costAvailability: CostAvailability;
  startedLabel: string | null;
  startedAtMs?: number | null;
  lastActivityLabel: string | null;
  lastActivityAtMs?: number | null;
  updatedLabel?: string | null;
  updatedAtMs?: number | null;
  autonomy?: number | null;
  provenance?: SessionProvenance | null;
};

export type SessionsSeamCellRenderer = (
  row: SessionTableRow,
  options: Readonly<{ uncapped?: boolean }>
) => ReactNode;
