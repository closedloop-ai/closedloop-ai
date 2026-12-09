export function isPgInstantText(text: string): boolean {
  const match = ISO_DATE_TIME_PATTERN.exec(text);
  if (!match) {
    return false;
  }
  const [
    year = 0,
    month = 0,
    day = 0,
    hour = 0,
    minute = 0,
    second = 0,
    offsetHour = 0,
    offsetMinute = 0,
  ] = match.slice(1).map((field) => Number(field ?? 0));
  const real =
    year >= 1 &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month) &&
    hour <= 23 &&
    minute <= 59 &&
    second <= 59 &&
    offsetHour <= PG_MAX_OFFSET_HOURS &&
    offsetMinute <= 59;
  return real && Number.isFinite(Date.parse(text));
}

const ISO_DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:[Zz]|[+-](\d{2}):?(\d{2}))?)?$/;

const PG_MAX_OFFSET_HOURS = 15;

const MAX_TIME_MS = 8_640_000_000_000_000;

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function isPgInstantMs(ms: number): boolean {
  return (
    Math.abs(ms) <= MAX_TIME_MS && isPgInstantText(new Date(ms).toISOString())
  );
}
