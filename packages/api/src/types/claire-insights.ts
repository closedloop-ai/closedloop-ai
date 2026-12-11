import { z } from "zod";

export const claireCountValidator = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER);
const count = claireCountValidator;
const rate = z.number().min(0).max(1).nullable();

export const claireInsightsValidator = z.object({
  lookups: count,
  hits: count,
  misses: count,
  refused: count,
  hitRate: rate,
  missRate: rate,
  unsafeReuseRate: rate,
  published: count,
  reusedArtifacts: count,
  reuseRate: rate,
  avoidedModelCalls: count,
  avoidedInputTokens: count,
  avoidedOutputTokens: count,
  avoidedCostUsd: z.number().nonnegative().finite().nullable(),
  timeSavedMs: count,
  hitsWithoutAuthoringCost: count,
  unpricedHits: count,
  coordination: z.object({
    announcements: count,
    delivered: count,
    acknowledged: count,
  }),
});
export type ClaireInsights = z.infer<typeof claireInsightsValidator>;
