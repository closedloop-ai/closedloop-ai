import type { Artifact } from "../evidence-terms.ts";

export const ruleSwitches = {
  absentLaunchWithoutArtifact: "orchestration",
  receiptlessAdmission: false,
} as const;

export type ConsumerUse = {
  artifact: Artifact;
  proved: boolean;
  weight?: number;
};

export type UseWeight = { artifact: Artifact; weight: number };

export function weightConsumers(
  consumers: readonly ConsumerUse[]
): UseWeight[] {
  const proven = consumers.filter(({ proved }) => proved);
  const weighted = proven.every(
    ({ weight }) =>
      weight !== undefined && Number.isFinite(weight) && weight > 0
  );
  return proven.map(({ artifact, weight }) => ({
    artifact,
    weight: weighted ? (weight ?? 1) : 1,
  }));
}

export function classifyAbsentLaunch(
  malformedParentWrite: boolean,
  disposition:
    | "orchestration"
    | "unknown" = ruleSwitches.absentLaunchWithoutArtifact
): "orchestration" | "unknown" {
  return malformedParentWrite ? "unknown" : disposition;
}

export function cardAdmission(receiptConfirmsShare: boolean): boolean {
  return receiptConfirmsShare || ruleSwitches.receiptlessAdmission;
}
