const dateOnlyFormatters = new Map<string, Intl.DateTimeFormat | null>();

export function getDateOnlyFormatter(
  timeZone: string
): Intl.DateTimeFormat | null {
  const cached = dateOnlyFormatters.get(timeZone);
  if (cached !== undefined) {
    return cached;
  }
  let formatter: Intl.DateTimeFormat | null = null;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    formatter = null;
  }
  dateOnlyFormatters.set(timeZone, formatter);
  return formatter;
}

export function toIsoDateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function toLocalDateOnly(
  value: Date,
  timeZone: string | null | undefined
): string {
  if (!timeZone) {
    return toIsoDateOnly(value);
  }
  const formatter = getDateOnlyFormatter(timeZone);
  if (!formatter) {
    return toIsoDateOnly(value);
  }
  return formatter.format(value);
}

export function isValidTimeZone(timeZone: string): boolean {
  return getDateOnlyFormatter(timeZone) !== null;
}

const OFFSET_TIME_ZONE_PATTERN = /^([+-])(\d{2}):?(\d{2})?$/;

export function canonicalizeTimeZone(timeZone: string): string | null {
  if (!isValidTimeZone(timeZone)) {
    return null;
  }
  const offsetMatch = OFFSET_TIME_ZONE_PATTERN.exec(timeZone);
  if (!offsetMatch) {
    return timeZone;
  }
  const [, sign, hoursText, minutesText] = offsetMatch;
  if (minutesText && minutesText !== "00") {
    return null;
  }
  const hours = Number.parseInt(hoursText, 10);
  if (hours === 0) {
    return "UTC";
  }
  const invertedSign = sign === "+" ? "-" : "+";
  const etcZone = `Etc/GMT${invertedSign}${hours}`;
  return isValidTimeZone(etcZone) ? etcZone : null;
}
