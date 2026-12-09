const HOURS_PER_DAY = 24;

export const FALLBACK_QUEUE_TTL_HOURS = 12;

export function getQueueTtlHours(): number {
  const raw = process.env.PREVIEW_QUEUE_SCHEMA_TTL_HOURS;
  if (raw === undefined || raw === "") {
    return FALLBACK_QUEUE_TTL_HOURS;
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : FALLBACK_QUEUE_TTL_HOURS;
}

export function getQueueTtlDays(): number {
  return getQueueTtlHours() / HOURS_PER_DAY;
}
