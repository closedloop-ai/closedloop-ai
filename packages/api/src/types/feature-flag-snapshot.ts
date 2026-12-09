import { z } from "zod";

export const FEATURE_FLAG_SNAPSHOT_MAX_FLAGS = 1000;
export const FEATURE_FLAG_SNAPSHOT_MAX_KEY_LENGTH = 200;
const FEATURE_FLAG_SNAPSHOT_MAX_ID_LENGTH = 200;
const FEATURE_FLAG_SNAPSHOT_MAX_VARIANT_LENGTH = 200;

export const featureFlagSnapshotSchema = z.object({
  takenAt: z.iso.datetime(),
  distinctId: z.string().min(1).max(FEATURE_FLAG_SNAPSHOT_MAX_ID_LENGTH),
  orgId: z.string().min(1).max(FEATURE_FLAG_SNAPSHOT_MAX_ID_LENGTH).optional(),
  flags: z
    .record(
      z.string().min(1).max(FEATURE_FLAG_SNAPSHOT_MAX_KEY_LENGTH),
      z.union([
        z.boolean(),
        z.string().max(FEATURE_FLAG_SNAPSHOT_MAX_VARIANT_LENGTH),
      ])
    )
    .refine(
      (flags) => Object.keys(flags).length <= FEATURE_FLAG_SNAPSHOT_MAX_FLAGS,
      { message: `At most ${FEATURE_FLAG_SNAPSHOT_MAX_FLAGS} flags` }
    ),
});

export type FeatureFlagSnapshot = z.infer<typeof featureFlagSnapshotSchema>;

export const FEATURE_FLAG_SNAPSHOT_ROUTE_PATH =
  "/preview-schemas/feature-flag-snapshot" as const;

export const FEATURE_FLAG_SNAPSHOT_OIDC_AUDIENCE =
  "closedloop-preview-schema-feature-flag-snapshot" as const;

export const featureFlagSnapshotRequestSchema = z.object({
  branch: z.string().min(1),
  snapshot: featureFlagSnapshotSchema,
});

export type FeatureFlagSnapshotRequest = z.infer<
  typeof featureFlagSnapshotRequestSchema
>;

export const PINNED_FEATURE_FLAGS_ROUTE_PATH = "/feature-flags/pinned" as const;

export const pinnedFeatureFlagsResponseSchema = z.object({
  snapshot: featureFlagSnapshotSchema
    .pick({ takenAt: true, flags: true })
    .nullable(),
});

export type PinnedFeatureFlagsResponse = z.infer<
  typeof pinnedFeatureFlagsResponseSchema
>;
