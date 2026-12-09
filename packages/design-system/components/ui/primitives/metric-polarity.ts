
export const MetricPolarity = {
  HigherIsBetter: "higher-is-better",
  LowerIsBetter: "lower-is-better",
  Neutral: "neutral",
} as const;
export type MetricPolarity =
  (typeof MetricPolarity)[keyof typeof MetricPolarity];

export const DeltaSentiment = {
  Improvement: "improvement",
  Regression: "regression",
  Neutral: "neutral",
} as const;
export type DeltaSentiment =
  (typeof DeltaSentiment)[keyof typeof DeltaSentiment];

export const MetricDeltaTreatment = {
  Legacy: "legacy",
  NeutralPill: "neutral-pill",
  UnifiedPill: "unified-pill",
} as const;
export type MetricDeltaTreatment =
  (typeof MetricDeltaTreatment)[keyof typeof MetricDeltaTreatment];

export const DELTA_SENTIMENT_CAPTION: Record<DeltaSentiment, string | null> = {
  [DeltaSentiment.Improvement]: "better",
  [DeltaSentiment.Regression]: "worse",
  [DeltaSentiment.Neutral]: null,
};

export const DELTA_SENTIMENT_PILL_CLASS: Record<DeltaSentiment, string> = {
  [DeltaSentiment.Improvement]: "bg-success/10 text-success",
  [DeltaSentiment.Regression]: "bg-destructive/10 text-destructive",
  [DeltaSentiment.Neutral]: "text-muted-foreground",
};

export const DELTA_SENTIMENT_UNIFIED_PILL_CLASS: Record<
  DeltaSentiment,
  string
> = {
  [DeltaSentiment.Improvement]: "bg-success/10 text-success",
  [DeltaSentiment.Regression]: "bg-destructive/10 text-destructive",
  [DeltaSentiment.Neutral]: "bg-foreground/5 text-muted-foreground",
};

export const DELTA_PILL_GEOMETRY_CLASS = "rounded-full px-2 py-0.5";

export function isComparableDelta(delta: number): boolean {
  return Number.isFinite(delta);
}

export const DELTA_SENTIMENT_TEXT_CLASS: Record<DeltaSentiment, string> = {
  [DeltaSentiment.Improvement]: "text-success",
  [DeltaSentiment.Regression]: "text-destructive",
  [DeltaSentiment.Neutral]: "text-muted-foreground",
};

export function deltaSentiment(
  deltaPct: number,
  polarity: MetricPolarity
): DeltaSentiment {
  if (deltaPct === 0) {
    return DeltaSentiment.Neutral;
  }
  const rising = deltaPct > 0;
  switch (polarity) {
    case MetricPolarity.HigherIsBetter:
      return rising ? DeltaSentiment.Improvement : DeltaSentiment.Regression;
    case MetricPolarity.LowerIsBetter:
      return rising ? DeltaSentiment.Regression : DeltaSentiment.Improvement;
    case MetricPolarity.Neutral:
      return DeltaSentiment.Neutral;
    default:
      return assertUnreachablePolarity(polarity);
  }
}

function assertUnreachablePolarity(polarity: never): never {
  throw new Error(`Unhandled metric polarity: ${String(polarity)}`);
}

export function isScoredSentiment(sentiment: DeltaSentiment): boolean {
  return sentiment !== DeltaSentiment.Neutral;
}

const TREATMENT_PILLS_EVERY_TONE: Record<MetricDeltaTreatment, boolean> = {
  [MetricDeltaTreatment.Legacy]: false,
  [MetricDeltaTreatment.NeutralPill]: true,
  [MetricDeltaTreatment.UnifiedPill]: true,
};

export function deltaPillClass(
  sentiment: DeltaSentiment,
  treatment: MetricDeltaTreatment
): string {
  if (TREATMENT_PILLS_EVERY_TONE[treatment]) {
    return DELTA_SENTIMENT_UNIFIED_PILL_CLASS[sentiment];
  }
  return DELTA_SENTIMENT_PILL_CLASS[sentiment];
}

export function deltaPillGeometryClass(
  sentiment: DeltaSentiment,
  treatment: MetricDeltaTreatment
): string {
  if (TREATMENT_PILLS_EVERY_TONE[treatment]) {
    return DELTA_PILL_GEOMETRY_CLASS;
  }
  return isScoredSentiment(sentiment) ? DELTA_PILL_GEOMETRY_CLASS : "";
}

export function deltaVerdictCaption(
  sentiment: DeltaSentiment,
  treatment: MetricDeltaTreatment
): string | null {
  if (treatment === MetricDeltaTreatment.UnifiedPill) {
    return null;
  }
  return DELTA_SENTIMENT_CAPTION[sentiment];
}
