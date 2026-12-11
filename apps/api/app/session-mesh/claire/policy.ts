/** ISS-11142 V1: validity is 30-60 seconds plus workspace identity, never inferred invalidation. */
export const CLAIRE_ARTIFACT_TTL_SECONDS = 60;
export const CLAIRE_EXPIRED_ARTIFACT_GRACE_MS = 3_600_000;
export const CLAIRE_EVENT_RETENTION_MS = 90 * 86_400_000;
export const CLAIRE_ANNOUNCEMENT_PREFIX = "claire:";

export const ClaireEventType = {
  Publish: "publish",
  Lookup: "lookup",
} as const;
export type ClaireEventType =
  (typeof ClaireEventType)[keyof typeof ClaireEventType];
