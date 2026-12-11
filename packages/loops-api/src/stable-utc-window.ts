export function stableUtcDayStart(now: Date, dayOffset = 0): Date {
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + dayOffset
    )
  );
}

export function stableUtcDayEnd(now: Date): Date {
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      23,
      59,
      59,
      999
    )
  );
}

export function stableUtcDayWindow(
  days: number,
  now: Date
): { start: Date; end: Date } {
  return {
    start: stableUtcDayStart(now, -days + 1),
    end: stableUtcDayEnd(now),
  };
}

export function stableUtcWindowElapsedEnd(end: Date, now: Date): Date {
  return new Date(Math.min(now.getTime(), end.getTime()));
}

export function stableUtcPriorWindow(
  start: Date,
  end: Date,
  elapsedEnd: Date
): { start: Date; end: Date } | null {
  const elapsedMs = elapsedEnd.getTime() - start.getTime();
  if (elapsedMs <= 0) {
    return null;
  }
  const priorStartMs = start.getTime() - (end.getTime() - start.getTime() + 1);
  return {
    start: new Date(priorStartMs),
    end: new Date(priorStartMs + elapsedMs),
  };
}

export function stableUtcListWindow(
  days: number | null,
  now: Date
): { startDate?: string; endDate?: string } {
  if (days === null) {
    return {};
  }
  const { start, end } = stableUtcDayWindow(days, now);
  return { startDate: start.toISOString(), endDate: end.toISOString() };
}
