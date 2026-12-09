export const PenseroBackfillMode = {
  Sweep: "sweep",
  Validate: "validate",
} as const;
export type PenseroBackfillMode =
  (typeof PenseroBackfillMode)[keyof typeof PenseroBackfillMode];

const ACCEPTED_MODES: readonly string[] = Object.values(PenseroBackfillMode);

export const PENSERO_BACKFILL_MODE_VALUES = ACCEPTED_MODES.join(", ");

export function parsePenseroBackfillMode(
  rawMode: string | null
): PenseroBackfillMode | null {
  if (rawMode === null) {
    return PenseroBackfillMode.Sweep;
  }
  return isPenseroBackfillMode(rawMode) ? rawMode : null;
}

function isPenseroBackfillMode(value: string): value is PenseroBackfillMode {
  return ACCEPTED_MODES.includes(value);
}
