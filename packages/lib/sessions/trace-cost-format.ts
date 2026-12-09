export function formatTraceCostUsd(value: number): string {
  return `$${value.toFixed(2)}`;
}

const PRECISE_COST_MAX_FRACTION_DIGITS = 4;

const PRECISE_COST_SMALLEST_UNIT = 10 ** -PRECISE_COST_MAX_FRACTION_DIGITS;

const PRECISE_COST_ZERO_ROUNDING_FLOOR = PRECISE_COST_SMALLEST_UNIT / 2;

const PRECISE_COST_BELOW_FLOOR = `< $${PRECISE_COST_SMALLEST_UNIT.toFixed(
  PRECISE_COST_MAX_FRACTION_DIGITS
)}`;

const PRECISE_COST_ABOVE_NEGATIVE_FLOOR = `> -$${PRECISE_COST_SMALLEST_UNIT.toFixed(
  PRECISE_COST_MAX_FRACTION_DIGITS
)}`;

export function formatTraceCostPrecise(value: number): string {
  const abs = Math.abs(value);
  if (abs === 0 || abs >= 0.01) {
    return formatTraceCostUsd(value);
  }
  if (abs < PRECISE_COST_ZERO_ROUNDING_FLOOR) {
    return value < 0
      ? PRECISE_COST_ABOVE_NEGATIVE_FLOOR
      : PRECISE_COST_BELOW_FLOOR;
  }
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: PRECISE_COST_MAX_FRACTION_DIGITS,
  })}`;
}

export function formatTraceCostForDisplay(value: number | null): string | null {
  if (value == null) {
    return null;
  }
  return formatTraceCostPrecise(value);
}
