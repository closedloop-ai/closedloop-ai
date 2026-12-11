export const MaintenancePhase = {
  Rebuild: "rebuild",
  ArtifactLinks: "artifact-links",
} as const;

export type MaintenancePhase =
  (typeof MaintenancePhase)[keyof typeof MaintenancePhase];

export const MAINTENANCE_PHASES = Object.values(MaintenancePhase);

export type MaintenanceIdlePayload = {
  active: false;
  phase: null;
};

export type MaintenanceCountlessPayload = {
  active: true;
  phase: Exclude<MaintenancePhase, typeof MaintenancePhase.Rebuild> | null;
};

export type MaintenanceRebuildPayload = {
  active: true;
  phase: typeof MaintenancePhase.Rebuild;
  processed?: number;
  total?: number;
};

export type MaintenanceProgressPayload =
  | MaintenanceIdlePayload
  | MaintenanceCountlessPayload
  | MaintenanceRebuildPayload;

export type MaintenanceProgressWireKey =
  | keyof MaintenanceIdlePayload
  | keyof MaintenanceCountlessPayload
  | keyof MaintenanceRebuildPayload;

export function isCountablePopulation(
  processed: number,
  total: number
): boolean {
  return (
    Number.isSafeInteger(processed) &&
    Number.isSafeInteger(total) &&
    processed >= 0 &&
    total > 0 &&
    processed <= total
  );
}
