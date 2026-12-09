import type { MonitoredActivityRetainedSnapshot } from "@repo/api/src/types/artifact-activity";
import { BranchActivityEvidenceCompleteness } from "@repo/api/src/types/branch-activity";
import { MonitoredSessionActivityEventKind } from "@repo/api/src/types/branch-activity-kind";
import {
  MonitoredHoldExpiryCause,
  MonitoredTargetDisposition,
} from "@repo/api/src/types/monitored-activity-target";
import {
  ArtifactRefTargetKind,
  PR_INT_MAX,
} from "@repo/api/src/types/session-artifact-link";
import { z } from "zod";

const retainedSnapshotFields = {
  url: z.string().optional(),
  eventKind: z.enum(MonitoredSessionActivityEventKind),
  occurredAt: z.union([z.iso.datetime(), z.iso.datetime({ precision: -1 })]),
  completeness: z.union([
    z.literal(BranchActivityEvidenceCompleteness.Complete),
    z.literal(BranchActivityEvidenceCompleteness.Partial),
  ]),
  disposition: z.enum(MonitoredTargetDisposition),
  holdExpiryCause: z.enum(MonitoredHoldExpiryCause).optional(),
};

export const MONITORED_ACTIVITY_RETAINED_SNAPSHOT_SCHEMA = z.discriminatedUnion(
  "kind",
  [
    z.object({
      kind: z.literal(ArtifactRefTargetKind.Branch),
      repositoryFullName: z.string(),
      branchName: z.string().min(1),
      ...retainedSnapshotFields,
    }),
    z.object({
      kind: z.literal(ArtifactRefTargetKind.PullRequest),
      repositoryFullName: z.string(),
      prNumber: z.number().int().positive().max(PR_INT_MAX),
      ...retainedSnapshotFields,
    }),
  ]
) satisfies z.ZodType<MonitoredActivityRetainedSnapshot>;
