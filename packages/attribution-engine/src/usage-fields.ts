import {
  Harness,
  TokenKind,
  type UnfamiliarUsage,
  type Units,
} from "./model.ts";
import { integer, object } from "./transcript-fields.ts";

type UsageField = readonly [TokenKind, unknown];

export function parseUnits(
  value: unknown,
  harness: Harness
): Units | undefined {
  const raw = object(value);
  const fields: UsageField[] = [[TokenKind.Output, raw.output_tokens]];
  if (harness === Harness.Claude) {
    fields.push(
      [TokenKind.Input, raw.input_tokens],
      [TokenKind.CacheRead, raw.cache_read_input_tokens ?? undefined],
      [TokenKind.WebSearch, object(raw.server_tool_use).web_search_requests],
      ...claudeWriteFields(raw)
    );
  } else {
    const cached = raw.cached_input_tokens ?? raw.cache_read_input_tokens;
    const input = integer(raw.input_tokens);
    const read = integer(cached);
    if (
      cached !== undefined &&
      (read === undefined || (input !== undefined && read > input))
    ) {
      return undefined;
    }
    fields.push(
      [TokenKind.CacheRead, cached],
      [
        TokenKind.CacheWriteUnknown,
        raw.cache_write_input_tokens ?? raw.cache_write_tokens,
      ],
      [
        TokenKind.Input,
        input === undefined ? raw.input_tokens : input - (read ?? 0),
      ],
      [TokenKind.WebSearch, raw.web_search_requests]
    );
  }
  const units: Units = {};
  for (const [key, val] of fields) {
    if (val !== undefined) {
      const n = integer(val);
      if (n === undefined) {
        return undefined;
      }
      units[key] = n;
    }
  }
  return Object.keys(units).length ? units : undefined;
}

function claudeWriteFields(raw: Record<string, unknown>): UsageField[] {
  const split = object(raw.cache_creation);
  const short = split.ephemeral_5m_input_tokens;
  const long = split.ephemeral_1h_input_tokens;
  const sum = (integer(short) ?? 0) + (integer(long) ?? 0);
  const reported = raw.cache_creation_input_tokens ?? undefined;
  const write = integer(reported);
  const remainder = write === undefined ? reported : write - sum;
  return [
    [TokenKind.CacheWrite5m, short],
    [TokenKind.CacheWrite1h, long],
    [
      TokenKind.CacheWriteUnknown,
      remainder === 0 && sum > 0 ? undefined : remainder,
    ],
  ];
}

export function unfamiliarUsage(value: unknown): UnfamiliarUsage[] | undefined {
  const measured = Object.entries(object(value)).flatMap(([name, raw]) => {
    if (knownUsageKeys.has(name) || !tokenField.test(name)) {
      return [];
    }
    const count = integer(raw);
    return count === undefined ? [] : [{ name, count }];
  });
  return measured.length ? measured : undefined;
}

const tokenField = /^[a-z][a-z0-9_]{0,55}_tokens$/;
const knownUsageKeys = new Set([
  "cache_creation_input_tokens",
  "cache_read_input_tokens",
  "cache_write_input_tokens",
  "cache_write_tokens",
  "cached_input_tokens",
  "input_tokens",
  "output_tokens",
  "reasoning_output_tokens",
  "reasoning_tokens",
  "total_tokens",
]);
