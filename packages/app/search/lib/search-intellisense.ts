import {
  OFFERED_STATUS_VALUES,
  PRIORITY_VALUES,
  SEARCH_FILTER_KEYS,
  type SearchFilterKeyMeta,
  type SearchFilterOperator,
  SearchSuggestionSource,
} from "@repo/api/src/types/search-query";

export const IntellisenseMode = {
  FilterKeys: "filter-keys",
  StaticValues: "static-values",
  DynamicValues: "dynamic-values",
  Members: "members",
  FreeText: "free-text",
} as const;
export type IntellisenseMode =
  (typeof IntellisenseMode)[keyof typeof IntellisenseMode];

export type ActiveToken = {
  text: string;
  start: number;
  end: number;
};

export type IntellisenseState = {
  mode: IntellisenseMode;
  token: ActiveToken;
  filter: string;
  keyMeta?: SearchFilterKeyMeta;
  operator?: SearchFilterOperator;
  staticValues?: readonly string[];
};

export type FilterKeySuggestion = {
  meta: SearchFilterKeyMeta;
  operators: SearchFilterOperator[];
};

const OWNER_PREFIX = "@";
const WHITESPACE = /\s/;
const OPERATOR_TOKENS = [">=", "<=", "!=", ":", "=", ">", "<"] as const;

const OWNER_KEY_META = SEARCH_FILTER_KEYS.find((k) => k.key === "owner");

export function activeTokenAt(raw: string, caret: number): ActiveToken {
  const clampedCaret = Math.max(0, Math.min(caret, raw.length));
  let start = clampedCaret;
  while (start > 0 && !WHITESPACE.test(raw[start - 1])) {
    start -= 1;
  }
  let end = clampedCaret;
  while (end < raw.length && !WHITESPACE.test(raw[end])) {
    end += 1;
  }
  return { text: raw.slice(start, end), start, end };
}

function splitAtOperator(token: string): {
  keyRaw: string;
  operator: string;
  value: string;
} | null {
  for (const op of OPERATOR_TOKENS) {
    const idx = token.indexOf(op);
    if (idx > 0) {
      return {
        keyRaw: token.slice(0, idx),
        operator: op,
        value: token.slice(idx + op.length),
      };
    }
  }
  return null;
}

function findKeyMeta(keyRaw: string): SearchFilterKeyMeta | undefined {
  const lower = keyRaw.toLowerCase();
  return SEARCH_FILTER_KEYS.find(
    (meta) => meta.key !== "owner" && meta.key === lower
  );
}

function staticValuesFor(
  meta: SearchFilterKeyMeta
): readonly string[] | undefined {
  if (meta.valueSource !== SearchSuggestionSource.Static) {
    return;
  }
  if (meta.key === "status") {
    return OFFERED_STATUS_VALUES;
  }
  if (meta.key === "priority") {
    return PRIORITY_VALUES;
  }
  return meta.staticValues;
}

function valueMode(meta: SearchFilterKeyMeta): IntellisenseMode {
  return meta.valueSource === SearchSuggestionSource.Dynamic
    ? IntellisenseMode.DynamicValues
    : IntellisenseMode.StaticValues;
}

function operatorMember(op: string): SearchFilterOperator {
  return op === ":" ? "=" : (op as SearchFilterOperator);
}

export function intellisenseStateAt(
  raw: string,
  caret: number
): IntellisenseState {
  const token = activeTokenAt(raw, caret);
  const { text } = token;

  if (text.startsWith(OWNER_PREFIX)) {
    return {
      mode: IntellisenseMode.Members,
      token,
      filter: text.slice(1).toLowerCase(),
    };
  }

  const split = splitAtOperator(text);
  if (split === null) {
    return {
      mode: IntellisenseMode.FilterKeys,
      token,
      filter: text.toLowerCase(),
    };
  }

  const meta = findKeyMeta(split.keyRaw);
  if (meta === undefined) {
    return { mode: IntellisenseMode.FreeText, token, filter: "" };
  }

  return {
    mode: valueMode(meta),
    token,
    filter: split.value.toLowerCase(),
    keyMeta: meta,
    operator: operatorMember(split.operator),
    staticValues: staticValuesFor(meta),
  };
}

export function filterKeySuggestions(filter: string): FilterKeySuggestion[] {
  const lower = filter.toLowerCase();
  return SEARCH_FILTER_KEYS.filter(
    (meta) => meta.key !== "owner" && meta.key.startsWith(lower)
  ).map((meta) => ({ meta, operators: meta.operators }));
}

export function filterStaticValues(
  values: readonly string[],
  filter: string
): string[] {
  const lower = filter.toLowerCase();
  if (lower.length === 0) {
    return [...values];
  }
  return values.filter((value) => value.toLowerCase().includes(lower));
}

export function commitFilterValue(
  raw: string,
  token: ActiveToken,
  keyMeta: SearchFilterKeyMeta,
  operator: SearchFilterOperator,
  value: string
): { text: string; caret: number } {
  const opText = operator === "=" ? ":" : operator;
  const key = keyMeta.key === "owner" ? "" : keyMeta.key;
  const quoted = value.includes(" ") ? `"${value}"` : value;
  return spliceToken(raw, token, `${key}${opText}${quoted}`, true);
}

export function commitMemberMention(
  raw: string,
  token: ActiveToken,
  handle: string
): { text: string; caret: number } {
  const quoted = handle.includes(" ") ? `"${handle}"` : handle;
  return spliceToken(raw, token, `${OWNER_PREFIX}${quoted}`, true);
}

export function commitFilterKey(
  raw: string,
  token: ActiveToken,
  keyMeta: SearchFilterKeyMeta
): { text: string; caret: number } {
  const replacement =
    keyMeta.key === "owner" ? OWNER_PREFIX : `${keyMeta.key}:`;
  return spliceToken(raw, token, replacement);
}

export function ownerLabel(): string {
  return OWNER_KEY_META?.label ?? "Owner";
}

function spliceToken(
  raw: string,
  token: ActiveToken,
  replacement: string,
  commitTrailingSpace = false
): { text: string; caret: number } {
  const before = raw.slice(0, token.start);
  const after = raw.slice(token.end);
  const needsSpace =
    commitTrailingSpace && !(after.length > 0 && WHITESPACE.test(after[0]));
  const suffix = needsSpace ? " " : "";
  const text = `${before}${replacement}${suffix}${after}`;
  return { text, caret: token.start + replacement.length + suffix.length };
}
