import { z } from "zod";

/**
 * ISS-14615: one session cost aggregate over a list's whole matching
 * population, the wire shape the Sessions summary (in-window estimated spend)
 * and the Branches analytics (attributed stored shares) both carry beside
 * their other figures. Documents, Issues and Projects carry the same census as
 * `documentCostsResponseSchema`'s total and coverage.
 *
 * `measuredCount` of `populationCount` members have a known cost. When every
 * member does, `totalUsd` is the whole figure (a measured zero included);
 * otherwise `measuredSubsetTotalUsd` is the known members' subtotal, present
 * only when at least one is known. Optional on every response that carries
 * it: an older server omits it, and a client renders the shared unavailable
 * state.
 */
export const sessionCostAggregateSchema = z
  .object({
    populationCount: z.number().int().nonnegative(),
    measuredCount: z.number().int().nonnegative(),
    totalUsd: z.number().finite().nonnegative().optional(),
    measuredSubsetTotalUsd: z.number().finite().nonnegative().optional(),
  })
  .refine((aggregate) => aggregate.measuredCount <= aggregate.populationCount, {
    message: "measured members cannot exceed the population",
  });
export type SessionCostAggregate = z.infer<typeof sessionCostAggregateSchema>;

/** The aggregate from a census, by the one complete/partial rule. */
export function sessionCostAggregateOf(census: {
  populationCount: number;
  measuredCount: number;
  measuredTotalUsd: number;
}): SessionCostAggregate {
  const { populationCount, measuredCount, measuredTotalUsd } = census;
  if (measuredCount === populationCount) {
    return { populationCount, measuredCount, totalUsd: measuredTotalUsd };
  }
  return measuredCount > 0
    ? {
        populationCount,
        measuredCount,
        measuredSubsetTotalUsd: measuredTotalUsd,
      }
    : { populationCount, measuredCount };
}

/** `AgentSessionUsageSummary`'s in-window spend (ISS-14615). */
export type InWindowEstimatedCostFields = {
  /**
   * The matched sessions' estimated spend from token events inside the
   * request's date range (whole UTC days), each session once, spend with no
   * eligible recipient included. Not `totalEstimatedCost`, which sums each
   * matched session's lifetime cost. Omitted by a producer that does not read
   * it (an older API, the Desktop local fold); the card then renders the
   * shared unavailable state.
   */
  inWindowEstimatedCost?: SessionCostAggregate;
};
