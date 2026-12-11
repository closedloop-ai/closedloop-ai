import { z } from "zod";

export const SessionMeshSavingsPercentile = {
  Median: "median",
  Mean: "mean",
  P90: "p90",
} as const;
export type SessionMeshSavingsPercentile =
  (typeof SessionMeshSavingsPercentile)[keyof typeof SessionMeshSavingsPercentile];

export const sessionMeshTripsSavedValidator = z.object({
  median: z.number().nonnegative().finite().nullable(),
  mean: z.number().nonnegative().finite().nullable(),
  p90: z.number().nonnegative().finite().nullable(),
  observations: z.number().int().nonnegative().nullable(),
});
export type SessionMeshTripsSaved = z.infer<
  typeof sessionMeshTripsSavedValidator
>;

export const sessionMeshSavingsValidator = z.object({
  median: z.number().nonnegative().finite().nullable(),
  mean: z.number().nonnegative().finite().nullable(),
  p90: z.number().nonnegative().finite().nullable(),
  costPerRoundTripUsd: z.number().nonnegative().finite().nullable(),
  tripsSaved: sessionMeshTripsSavedValidator,
  engagedDeliveries: z.number().int().nonnegative().nullable(),
});
export type SessionMeshSavings = z.infer<typeof sessionMeshSavingsValidator>;

function isUsableCount(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function sessionMeshSavings(input: {
  engagedDeliveries: number | null;
  tripsSaved: SessionMeshTripsSaved;
  costPerRoundTripUsd: number | null;
}): SessionMeshSavings {
  const { engagedDeliveries, tripsSaved, costPerRoundTripUsd } = input;
  const deliveries = usableWholeCount(engagedDeliveries);
  const price = isUsableCount(costPerRoundTripUsd) ? costPerRoundTripUsd : null;
  const saved = sanitizeTripsSaved(tripsSaved);
  const project = (trips: number | null): number | null => {
    if (deliveries === null || price === null || trips === null) {
      return null;
    }
    const value = deliveries * trips * price;
    return Number.isFinite(value) ? value : null;
  };
  return {
    median: project(saved.median),
    mean: project(saved.mean),
    p90: project(saved.p90),
    costPerRoundTripUsd: price,
    tripsSaved: saved,
    engagedDeliveries: deliveries,
  };
}

function usableWholeCount(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    return null;
  }
  return value;
}

function sanitizeTripsSaved(
  tripsSaved: SessionMeshTripsSaved
): SessionMeshTripsSaved {
  const trip = (value: number | null): number | null =>
    isUsableCount(value) ? value : null;
  return {
    median: trip(tripsSaved.median),
    mean: trip(tripsSaved.mean),
    p90: trip(tripsSaved.p90),
    observations: usableWholeCount(tripsSaved.observations),
  };
}
