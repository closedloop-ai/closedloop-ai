export const FINDINGS_SURVIVAL_CORRELATION_NULL_THRESHOLD = 0.2;

export const FINDINGS_SURVIVAL_CORRELATION_MIN_PAIRS = 3;

export const FINDINGS_SURVIVAL_PARTIAL_CORRELATION_MIN_PAIRS = 4;

export const FINDINGS_SURVIVAL_CORRELATION_CONFIDENCE = 0.95;

const CONFIDENCE_DEVIATE = 1.959_963_985;

const MAX_TRANSFORMABLE_COEFFICIENT = 1 - 1e-9;

export const FindingsSurvivalCorrelationVerdict = {
  Positive: "positive",
  Negative: "negative",
  Null: "null",
  Unknown: "unknown",
} as const;
export type FindingsSurvivalCorrelationVerdict =
  (typeof FindingsSurvivalCorrelationVerdict)[keyof typeof FindingsSurvivalCorrelationVerdict];

export type FindingsSurvivalCorrelationInterval = {
  low: number;
  high: number;
  confidence: number;
};

export type FindingsSurvivalCorrelation = {
  verdict: FindingsSurvivalCorrelationVerdict;
  coefficient?: number;
  interval?: FindingsSurvivalCorrelationInterval;
  pairs: number;
  controls: number;
  nullThreshold: number;
};

function mean(values: readonly number[]): number {
  let total = 0;
  for (const value of values) {
    total += value;
  }
  return total / values.length;
}

function clampCoefficient(coefficient: number): number {
  return Math.min(1, Math.max(-1, coefficient));
}

export function findingsSurvivalPearson(
  xs: readonly number[],
  ys: readonly number[]
): number | undefined {
  if (
    xs.length !== ys.length ||
    xs.length < FINDINGS_SURVIVAL_CORRELATION_MIN_PAIRS
  ) {
    return undefined;
  }
  const xMean = mean(xs);
  const yMean = mean(ys);
  let covariance = 0;
  let xVariance = 0;
  let yVariance = 0;
  for (const [index, x] of xs.entries()) {
    const dx = x - xMean;
    const dy = (ys[index] ?? 0) - yMean;
    covariance += dx * dy;
    xVariance += dx * dx;
    yVariance += dy * dy;
  }
  if (xVariance === 0 || yVariance === 0) {
    return undefined;
  }
  const coefficient = covariance / Math.sqrt(xVariance * yVariance);
  return Number.isFinite(coefficient)
    ? clampCoefficient(coefficient)
    : undefined;
}

export function findingsSurvivalPartialPearson(
  xs: readonly number[],
  ys: readonly number[],
  controls: readonly number[]
): number | undefined {
  if (xs.length < FINDINGS_SURVIVAL_PARTIAL_CORRELATION_MIN_PAIRS) {
    return undefined;
  }
  const xy = findingsSurvivalPearson(xs, ys);
  const xc = findingsSurvivalPearson(xs, controls);
  const yc = findingsSurvivalPearson(ys, controls);
  if (xy === undefined || xc === undefined || yc === undefined) {
    return undefined;
  }
  const denominator = Math.sqrt((1 - xc * xc) * (1 - yc * yc));
  if (denominator === 0) {
    return undefined;
  }
  const coefficient = (xy - xc * yc) / denominator;
  return Number.isFinite(coefficient)
    ? clampCoefficient(coefficient)
    : undefined;
}

export function findingsSurvivalCorrelationInterval(
  coefficient: number,
  pairs: number,
  controls: number
): FindingsSurvivalCorrelationInterval | undefined {
  const degreesOfFreedom = pairs - 3 - controls;
  if (degreesOfFreedom <= 0) {
    return undefined;
  }
  const bounded = Math.min(
    Math.max(coefficient, -MAX_TRANSFORMABLE_COEFFICIENT),
    MAX_TRANSFORMABLE_COEFFICIENT
  );
  const centre = Math.atanh(bounded);
  const margin = CONFIDENCE_DEVIATE / Math.sqrt(degreesOfFreedom);
  return {
    low: clampCoefficient(Math.tanh(centre - margin)),
    high: clampCoefficient(Math.tanh(centre + margin)),
    confidence: FINDINGS_SURVIVAL_CORRELATION_CONFIDENCE,
  };
}

function verdictFor(
  coefficient: number,
  interval: FindingsSurvivalCorrelationInterval | undefined
): FindingsSurvivalCorrelationVerdict {
  const threshold = FINDINGS_SURVIVAL_CORRELATION_NULL_THRESHOLD;
  if (interval === undefined) {
    return FindingsSurvivalCorrelationVerdict.Unknown;
  }
  if (interval.low > 0 && coefficient >= threshold) {
    return FindingsSurvivalCorrelationVerdict.Positive;
  }
  if (interval.high < 0 && coefficient <= -threshold) {
    return FindingsSurvivalCorrelationVerdict.Negative;
  }
  if (interval.low >= -threshold && interval.high <= threshold) {
    return FindingsSurvivalCorrelationVerdict.Null;
  }
  return FindingsSurvivalCorrelationVerdict.Unknown;
}

export function findingsSurvivalCorrelation(
  coefficient: number | undefined,
  pairs: number,
  controls = 0
): FindingsSurvivalCorrelation {
  const base = {
    pairs,
    controls,
    nullThreshold: FINDINGS_SURVIVAL_CORRELATION_NULL_THRESHOLD,
  };
  if (coefficient === undefined) {
    return { verdict: FindingsSurvivalCorrelationVerdict.Unknown, ...base };
  }
  const interval = findingsSurvivalCorrelationInterval(
    coefficient,
    pairs,
    controls
  );
  return {
    verdict: verdictFor(coefficient, interval),
    coefficient,
    interval,
    ...base,
  };
}
