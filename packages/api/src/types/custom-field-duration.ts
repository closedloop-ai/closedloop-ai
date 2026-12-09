export const MS_PER_SECOND = 1000;
export const MS_PER_MINUTE = 60 * MS_PER_SECOND;
export const MS_PER_HOUR = 60 * MS_PER_MINUTE;
export const MS_PER_DAY = 24 * MS_PER_HOUR;

const DURATION_UNITS = [
  { suffix: "d", ms: MS_PER_DAY },
  { suffix: "h", ms: MS_PER_HOUR },
  { suffix: "m", ms: MS_PER_MINUTE },
  { suffix: "s", ms: MS_PER_SECOND },
  { suffix: "ms", ms: 1 },
] as const;

const DURATION_DISPLAY_UNITS = 2;

const DURATION_TOKEN_REGEX = /^(\d+(?:\.\d+)?)(d|h|m|s|ms)$/;
const BARE_NUMBER_REGEX = /^\d+(?:\.\d+)?$/;
const WHITESPACE_REGEX = /\s+/;

export function formatCustomFieldDurationMs(ms: number): string {
  if (!isValidCustomFieldDurationMs(ms)) {
    return "";
  }

  const parts: string[] = [];
  let remaining = Math.round(ms / MS_PER_SECOND) * MS_PER_SECOND;

  for (const unit of DURATION_UNITS) {
    if (parts.length === DURATION_DISPLAY_UNITS || unit.ms < MS_PER_SECOND) {
      break;
    }
    const count = Math.floor(remaining / unit.ms);
    if (count > 0) {
      parts.push(`${count}${unit.suffix}`);
      remaining -= count * unit.ms;
    }
  }

  return parts.length > 0 ? parts.join(" ") : "0s";
}

export function parseCustomFieldDurationMs(input: string): number | null {
  const trimmed = input.trim().toLowerCase();
  if (trimmed.length === 0) {
    return null;
  }

  if (BARE_NUMBER_REGEX.test(trimmed)) {
    return asStorableDuration(Number(trimmed) * MS_PER_SECOND);
  }

  let total = 0;
  for (const token of trimmed.split(WHITESPACE_REGEX)) {
    const match = DURATION_TOKEN_REGEX.exec(token);
    if (!match) {
      return null;
    }
    total += Number(match[1]) * suffixToMs(match[2]);
  }
  return asStorableDuration(total);
}

export function isValidCustomFieldDurationMs(ms: number): boolean {
  return Number.isFinite(ms) && ms >= 0;
}

function suffixToMs(suffix: string): number {
  return DURATION_UNITS.find((unit) => unit.suffix === suffix)?.ms ?? 1;
}

function asStorableDuration(ms: number): number | null {
  const rounded = Math.round(ms);
  return isValidCustomFieldDurationMs(rounded) ? rounded : null;
}
