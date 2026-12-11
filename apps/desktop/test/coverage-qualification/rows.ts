import {
  positiveIntFromEnv,
  QUALIFICATION_REPEATS_ENV,
} from "./qualification-env";

export const ROW_ANNOTATION = "qualification-row";
export const RACE_ANNOTATION = "qualification-race-pass-rate";
export const MINIMUM_RUNS_ANNOTATION = "qualification-race-minimum-runs";
export const VARIANT_ANNOTATION = "qualification-variant";

export type RaceRegistration = { passRate: number; minimumRuns: number };

export type VariantId = `${"W" | "N"}${number}:${string}`;

export function row(
  variant: VariantId,
  race?: RaceRegistration
): { annotation: { type: string; description: string }[] } {
  const id = variant.split(":", 1)[0] ?? variant;
  const annotation = [
    { type: ROW_ANNOTATION, description: id },
    { type: VARIANT_ANNOTATION, description: variant },
  ];
  if (race !== undefined) {
    annotation.push(
      { type: RACE_ANNOTATION, description: String(race.passRate) },
      { type: MINIMUM_RUNS_ANNOTATION, description: String(race.minimumRuns) }
    );
  }
  return { annotation };
}

export function repetitions(): number[] {
  return Array.from(
    { length: positiveIntFromEnv(process.env, QUALIFICATION_REPEATS_ENV, 1) },
    (_, i) => i + 1
  );
}
