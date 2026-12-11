const BYTES_PER_STEP = 1024;
const DECIMAL_UNITS = ["B", "KB", "MB", "GB"] as const;

export const UNKNOWN_BYTE_SIZE_LABEL = "an unknown size";

export function formatBinaryBytesWithDecimalLabels(
  bytes: number | null
): string {
  if (bytes == null) {
    return UNKNOWN_BYTE_SIZE_LABEL;
  }
  const lastUnitIndex = DECIMAL_UNITS.length - 1;
  let value = bytes;
  let unitIndex = 0;
  while (value >= BYTES_PER_STEP && unitIndex < lastUnitIndex) {
    value /= BYTES_PER_STEP;
    unitIndex += 1;
  }
  let rounded = unitIndex === 0 ? value : Math.round(value * 10) / 10;
  if (rounded >= BYTES_PER_STEP && unitIndex < lastUnitIndex) {
    rounded = Math.round((rounded / BYTES_PER_STEP) * 10) / 10;
    unitIndex += 1;
  }
  return `${rounded} ${DECIMAL_UNITS[unitIndex]}`;
}

export function formatBinaryBytes(bytes: number): string {
  if (bytes < BYTES_PER_STEP) {
    return `${bytes} B`;
  }
  if (bytes < BYTES_PER_STEP * BYTES_PER_STEP) {
    return `${(bytes / BYTES_PER_STEP).toFixed(1)} KiB`;
  }
  return `${(bytes / (BYTES_PER_STEP * BYTES_PER_STEP)).toFixed(1)} MiB`;
}
