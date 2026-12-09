import {
  CLAUDE_CODE_MAX_SECONDS_EXCLUSIVE,
  CLAUDE_CODE_MAX_USD_EXCLUSIVE,
  CLAUDE_CODE_SECONDS_DECIMAL_PATTERN,
  CLAUDE_CODE_SECONDS_DECIMAL_PLACES,
  CLAUDE_CODE_USD_DECIMAL_PATTERN,
  CLAUDE_CODE_USD_DECIMAL_PLACES,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";

type DecimalDomain = {
  pattern: RegExp;
  places: number;
  maxExclusive: number;
};

const USD_DOMAIN: DecimalDomain = {
  pattern: CLAUDE_CODE_USD_DECIMAL_PATTERN,
  places: CLAUDE_CODE_USD_DECIMAL_PLACES,
  maxExclusive: CLAUDE_CODE_MAX_USD_EXCLUSIVE,
};

const SECONDS_DOMAIN: DecimalDomain = {
  pattern: CLAUDE_CODE_SECONDS_DECIMAL_PATTERN,
  places: CLAUDE_CODE_SECONDS_DECIMAL_PLACES,
  maxExclusive: CLAUDE_CODE_MAX_SECONDS_EXCLUSIVE,
};

function decimalTextWithin(
  value: { toString(): string } | null,
  domain: DecimalDomain
): string | undefined {
  if (value === null) {
    return undefined;
  }
  const raw = value.toString().trim();
  if (domain.pattern.test(raw)) {
    return raw;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed >= domain.maxExclusive) {
    return undefined;
  }
  const fixed = parsed.toFixed(domain.places);
  return domain.pattern.test(fixed) ? fixed : undefined;
}

export function usdDecimalText(
  value: { toString(): string } | null
): string | undefined {
  return decimalTextWithin(value, USD_DOMAIN);
}

export function secondsDecimalText(
  value: { toString(): string } | null
): string | undefined {
  return decimalTextWithin(value, SECONDS_DOMAIN);
}
