const DURATION_TOKEN_PATTERN = /^(\d+(?:\.\d+)?)([a-z]+)$/i;

const TOKEN_SEPARATOR_PATTERN = /\s+/;

export const TRAILING_IDLE_TOKEN_PATTERN = /\s*\bidle\s*$/i;

export const TRACE_DURATION_MAX_CHARS = 32;

const UNIT_MS: Readonly<Record<string, number>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, number>, {
    h: 3_600_000,
    m: 60_000,
    s: 1000,
  })
);

export function parseTraceDurationMs(
  value: string | null | undefined
): number | null {
  if (value == null || value.length > TRACE_DURATION_MAX_CHARS) {
    return null;
  }
  const normalized = value.replace(TRAILING_IDLE_TOKEN_PATTERN, "").trim();
  if (normalized.length === 0) {
    return null;
  }
  let totalMs = 0;
  for (const token of normalized.split(TOKEN_SEPARATOR_PATTERN)) {
    const match = DURATION_TOKEN_PATTERN.exec(token);
    const amount = Number.parseFloat(match?.[1] ?? "");
    const unitMs = UNIT_MS[(match?.[2] ?? "").toLowerCase()];
    if (!(Number.isFinite(amount) && unitMs !== undefined)) {
      return null;
    }
    totalMs += amount * unitMs;
  }
  if (!Number.isFinite(totalMs)) {
    return null;
  }
  return Math.round(totalMs);
}
