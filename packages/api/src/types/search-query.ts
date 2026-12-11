import { Priority } from "./common.ts";
import { isPriority } from "./priority-contract.ts";
import {
  isSupportedSearchType,
  OFFERED_SEARCH_ENTITY_TYPES,
  type SearchEntityType,
} from "./search-entity-kind.ts";
import { SLUG_LOOKUP_PREFIXES } from "./slug-prefix.ts";

export const SearchFilterOperator = {
  Eq: "=",
  Neq: "!=",
  Gt: ">",
  Lt: "<",
  Gte: ">=",
  Lte: "<=",
} as const;
export type SearchFilterOperator =
  (typeof SearchFilterOperator)[keyof typeof SearchFilterOperator];

export const SearchFilterKey = {
  Type: "type",
  Status: "status",
  Priority: "priority",
  Project: "project",
  Updated: "updated",
} as const;
export type SearchFilterKey =
  (typeof SearchFilterKey)[keyof typeof SearchFilterKey];

export const PRIORITY_ORDINAL: Readonly<Record<Priority, number>> = {
  [Priority.Low]: 0,
  [Priority.Medium]: 1,
  [Priority.High]: 2,
  [Priority.Urgent]: 3,
};

export function priorityOrdinal(value: string): number | undefined {
  return isPriority(value) ? PRIORITY_ORDINAL[value] : undefined;
}

export const PRIORITY_VALUES: readonly Priority[] = Object.keys(
  PRIORITY_ORDINAL
)
  .filter(isPriority)
  .sort((left, right) => PRIORITY_ORDINAL[left] - PRIORITY_ORDINAL[right]);

export const PRIORITY_UNSET_VALUE = "NONE" as const;

export const PriorityFilterKind = {
  Ordinal: "ordinal",
  Unset: "unset",
} as const;
export type PriorityFilterKind =
  (typeof PriorityFilterKind)[keyof typeof PriorityFilterKind];

export const OFFERED_STATUS_VALUES = [
  "TRIAGE",
  "BACKLOG",
  "TODO",
  "IN_PROGRESS",
  "IN_REVIEW",
  "BLOCKED",
  "DONE",
  "CANCELED",
  "DRAFT",
  "CHANGES_REQUESTED",
  "APPROVED",
  "EXECUTED",
  "OBSOLETE",
  "NOT_STARTED",
  "COMPLETED",
  "ARCHIVED",
] as const;

export const RETIRED_LOOP_STATUS_VALUES = [
  "PENDING",
  "CLAIMED",
  "RUNNING",
  "FAILED",
  "CANCELLED",
  "TIMED_OUT",
] as const;

export const STATUS_VALUES = [
  ...OFFERED_STATUS_VALUES,
  ...RETIRED_LOOP_STATUS_VALUES,
] as const;

export type OwnerFilterToken = string;

export type TypeFilter = {
  kinds: SearchEntityType[];
};

export type StatusFilter = {
  operator: typeof SearchFilterOperator.Eq | typeof SearchFilterOperator.Neq;
  value: string;
};

export type PriorityFilter =
  | {
      kind: typeof PriorityFilterKind.Ordinal;
      operator: SearchFilterOperator;
      value: Priority;
    }
  | {
      kind: typeof PriorityFilterKind.Unset;
      operator:
        | typeof SearchFilterOperator.Eq
        | typeof SearchFilterOperator.Neq;
    };

export type ProjectFilter = {
  value: string;
};

export type UpdatedFilter =
  | { kind: "bound"; operator: SearchFilterOperator; date: Date }
  | { kind: "range"; from: Date; to: Date };

export type SearchFilters = {
  owner?: OwnerFilterToken[];
  type?: TypeFilter;
  status?: StatusFilter;
  priority?: PriorityFilter;
  project?: ProjectFilter;
  updated?: UpdatedFilter;
};

export type SearchFilterError = {
  token: string;
  message: string;
};

export type IdLookup = {
  uuid?: string;
  slug?: string;
};

export type ParsedSearchQuery = {
  text: string;
  filters: SearchFilters;
  errors: SearchFilterError[];
  idLookup?: IdLookup;
};

const OWNER_PREFIX = "@";
const KEY_OPERATORS: SearchFilterOperator[] = [
  SearchFilterOperator.Gte,
  SearchFilterOperator.Lte,
  SearchFilterOperator.Neq,
  SearchFilterOperator.Gt,
  SearchFilterOperator.Lt,
  SearchFilterOperator.Eq,
];
const RELATIVE_DAYS = /^(\d+)d$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const RANGE_SEPARATOR = "..";
const MS_PER_DAY = 86_400_000;
const WHITESPACE = /\s/;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const KNOWN_SLUG_RE = new RegExp(
  `^(?:${SLUG_LOOKUP_PREFIXES.join("|")})-\\d+$`,
  "i"
);

function tokenize(raw: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let inQuote = false;
  for (const char of raw) {
    if (char === '"') {
      inQuote = !inQuote;
      continue;
    }
    if (!inQuote && WHITESPACE.test(char)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += char;
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function isFilterKey(value: string): value is SearchFilterKey {
  return (Object.values(SearchFilterKey) as string[]).includes(value);
}

function splitKeyOperator(token: string): {
  key: SearchFilterKey;
  operator: SearchFilterOperator;
  value: string;
} | null {
  const lower = token.toLowerCase();
  const colon = lower.indexOf(":");
  if (colon > 0) {
    const key = lower.slice(0, colon);
    if (isFilterKey(key)) {
      return {
        key,
        operator: SearchFilterOperator.Eq,
        value: token.slice(colon + 1),
      };
    }
  }
  for (const op of KEY_OPERATORS) {
    const idx = lower.indexOf(op);
    if (idx > 0) {
      const key = lower.slice(0, idx);
      if (isFilterKey(key)) {
        return { key, operator: op, value: token.slice(idx + op.length) };
      }
    }
  }
  return null;
}

function resolveDate(raw: string, now: Date): Date | null {
  const trimmed = raw.trim();
  const relative = RELATIVE_DAYS.exec(trimmed);
  if (relative) {
    const days = Number(relative[1]);
    return new Date(now.getTime() - days * MS_PER_DAY);
  }
  if (ISO_DATE.test(trimmed)) {
    const date = new Date(`${trimmed}T00:00:00.000Z`);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = new Date(trimmed);
  return Number.isNaN(date.getTime()) ? null : date;
}

function parseType(
  filters: SearchFilters,
  token: string,
  operator: SearchFilterOperator,
  value: string,
  errors: SearchFilterError[]
): void {
  if (operator !== SearchFilterOperator.Eq) {
    errors.push({
      token,
      message: `:type supports ${SearchFilterOperator.Eq} only`,
    });
    return;
  }
  const normalized = value.trim().toLowerCase();
  if (!isSupportedSearchType(normalized)) {
    errors.push({ token, message: `Unknown type value: ${value}` });
    return;
  }
  const existing = filters.type?.kinds ?? [];
  if (existing.includes(normalized)) {
    filters.type = { kinds: existing };
    return;
  }
  filters.type = { kinds: [...existing, normalized] };
}

function parseStatus(
  token: string,
  operator: SearchFilterOperator,
  value: string,
  errors: SearchFilterError[]
): StatusFilter | undefined {
  if (
    operator !== SearchFilterOperator.Eq &&
    operator !== SearchFilterOperator.Neq
  ) {
    errors.push({
      token,
      message: `:status supports ${SearchFilterOperator.Eq} and ${SearchFilterOperator.Neq} only`,
    });
    return;
  }
  const normalized = value.trim().toUpperCase();
  if (!(STATUS_VALUES as readonly string[]).includes(normalized)) {
    errors.push({ token, message: `Unknown status value: ${value}` });
    return;
  }
  return { operator, value: normalized };
}

function parsePriority(
  token: string,
  operator: SearchFilterOperator,
  value: string,
  errors: SearchFilterError[]
): PriorityFilter | undefined {
  const normalized = value.trim().toUpperCase();
  if (normalized === PRIORITY_UNSET_VALUE) {
    if (
      operator !== SearchFilterOperator.Eq &&
      operator !== SearchFilterOperator.Neq
    ) {
      errors.push({
        token,
        message: `:priority=${PRIORITY_UNSET_VALUE} supports ${SearchFilterOperator.Eq} and ${SearchFilterOperator.Neq} only`,
      });
      return;
    }
    return { kind: PriorityFilterKind.Unset, operator };
  }
  if (!isPriority(normalized)) {
    errors.push({ token, message: `Unknown priority value: ${value}` });
    return;
  }
  return { kind: PriorityFilterKind.Ordinal, operator, value: normalized };
}

function parseProject(
  token: string,
  operator: SearchFilterOperator,
  value: string,
  errors: SearchFilterError[]
): ProjectFilter | undefined {
  if (operator !== SearchFilterOperator.Eq) {
    errors.push({
      token,
      message: `:project supports ${SearchFilterOperator.Eq} only`,
    });
    return;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    errors.push({ token, message: ":project requires a slug or name" });
    return;
  }
  return { value: trimmed };
}

function parseUpdated(
  token: string,
  operator: SearchFilterOperator,
  value: string,
  now: Date,
  errors: SearchFilterError[]
): UpdatedFilter | undefined {
  const trimmed = value.trim();
  if (trimmed.includes(RANGE_SEPARATOR)) {
    if (operator !== SearchFilterOperator.Eq) {
      errors.push({
        token,
        message: `:updated range requires the ${SearchFilterOperator.Eq} form (updated:from..to)`,
      });
      return;
    }
    const [rawFrom, rawTo] = trimmed.split(RANGE_SEPARATOR);
    const from = resolveDate(rawFrom, now);
    const to = resolveDate(rawTo, now);
    if (from === null || to === null) {
      errors.push({ token, message: `Invalid :updated range: ${value}` });
      return;
    }
    return { kind: "range", from, to };
  }
  const date = resolveDate(trimmed, now);
  if (date === null) {
    errors.push({ token, message: `Invalid :updated date: ${value}` });
    return;
  }
  return { kind: "bound", operator, date };
}

function applyFilter(
  filters: SearchFilters,
  token: string,
  key: SearchFilterKey,
  operator: SearchFilterOperator,
  value: string,
  now: Date,
  errors: SearchFilterError[]
): void {
  switch (key) {
    case SearchFilterKey.Type: {
      parseType(filters, token, operator, value, errors);
      return;
    }
    case SearchFilterKey.Status: {
      const parsed = parseStatus(token, operator, value, errors);
      if (parsed) {
        filters.status = parsed;
      }
      return;
    }
    case SearchFilterKey.Priority: {
      const parsed = parsePriority(token, operator, value, errors);
      if (parsed) {
        filters.priority = parsed;
      }
      return;
    }
    case SearchFilterKey.Project: {
      const parsed = parseProject(token, operator, value, errors);
      if (parsed) {
        filters.project = parsed;
      }
      return;
    }
    case SearchFilterKey.Updated: {
      const parsed = parseUpdated(token, operator, value, now, errors);
      if (parsed) {
        filters.updated = parsed;
      }
      return;
    }
    default: {
      const _exhaustive: never = key;
      throw new Error(`Unhandled search filter key: ${_exhaustive}`);
    }
  }
}

export function parseSearchQuery(
  raw: string,
  now: Date = new Date()
): ParsedSearchQuery {
  const filters: SearchFilters = {};
  const errors: SearchFilterError[] = [];
  const owner: OwnerFilterToken[] = [];
  const textTokens: string[] = [];
  let idLookup: IdLookup | undefined;

  for (const token of tokenize(raw)) {
    if (token.startsWith(OWNER_PREFIX) && token.length > 1) {
      owner.push(token.slice(1));
      continue;
    }
    const split = splitKeyOperator(token);
    if (split === null) {
      if (idLookup === undefined) {
        const detected = detectIdLookup(token);
        if (detected !== null) {
          idLookup = detected;
          continue;
        }
      }
      textTokens.push(token);
      continue;
    }
    if (split.value.trim().length === 0) {
      errors.push({ token, message: `${split.key} requires a value` });
      continue;
    }
    applyFilter(
      filters,
      token,
      split.key,
      split.operator,
      split.value,
      now,
      errors
    );
  }

  if (owner.length > 0) {
    filters.owner = owner;
  }

  const parsed: ParsedSearchQuery = {
    text: textTokens.join(" "),
    filters,
    errors,
  };
  if (idLookup !== undefined) {
    parsed.idLookup = idLookup;
  }
  return parsed;
}

export function hasStructuredFilters(filters: SearchFilters): boolean {
  return (
    filters.owner !== undefined ||
    filters.type !== undefined ||
    filters.status !== undefined ||
    filters.priority !== undefined ||
    filters.project !== undefined ||
    filters.updated !== undefined
  );
}

function detectIdLookup(token: string): IdLookup | null {
  if (UUID_RE.test(token)) {
    return { uuid: token };
  }
  if (KNOWN_SLUG_RE.test(token)) {
    return { slug: token };
  }
  return null;
}

export const TYPE_OPERATORS: SearchFilterOperator[] = [SearchFilterOperator.Eq];
export const STATUS_OPERATORS: SearchFilterOperator[] = [
  SearchFilterOperator.Eq,
  SearchFilterOperator.Neq,
];
export const PRIORITY_OPERATORS: SearchFilterOperator[] = [
  SearchFilterOperator.Eq,
  SearchFilterOperator.Neq,
  SearchFilterOperator.Gt,
  SearchFilterOperator.Lt,
  SearchFilterOperator.Gte,
  SearchFilterOperator.Lte,
];
export const PROJECT_OPERATORS: SearchFilterOperator[] = [
  SearchFilterOperator.Eq,
];
export const UPDATED_OPERATORS: SearchFilterOperator[] = [
  SearchFilterOperator.Eq,
  SearchFilterOperator.Gt,
  SearchFilterOperator.Lt,
  SearchFilterOperator.Gte,
  SearchFilterOperator.Lte,
];

export const SearchSuggestionSource = {
  Static: "static",
  Dynamic: "dynamic",
} as const;
export type SearchSuggestionSource =
  (typeof SearchSuggestionSource)[keyof typeof SearchSuggestionSource];

export type SearchFilterKeyMeta = {
  prefix: string;
  key: SearchFilterKey | "owner";
  label: string;
  operators: SearchFilterOperator[];
  valueSource: SearchSuggestionSource;
  staticValues?: readonly string[];
  dynamicEndpoint?: string;
};

export const SEARCH_FILTER_KEYS: SearchFilterKeyMeta[] = [
  {
    prefix: `${SearchFilterKey.Type}:`,
    key: SearchFilterKey.Type,
    label: "Type",
    operators: TYPE_OPERATORS,
    valueSource: SearchSuggestionSource.Static,
    staticValues: OFFERED_SEARCH_ENTITY_TYPES,
  },
  {
    prefix: OWNER_PREFIX,
    key: "owner",
    label: "Owner",
    operators: [SearchFilterOperator.Eq],
    valueSource: SearchSuggestionSource.Dynamic,
    dynamicEndpoint: "GET /organizations/members",
  },
  {
    prefix: `${SearchFilterKey.Status}:`,
    key: SearchFilterKey.Status,
    label: "Status",
    operators: STATUS_OPERATORS,
    valueSource: SearchSuggestionSource.Static,
    staticValues: OFFERED_STATUS_VALUES,
  },
  {
    prefix: `${SearchFilterKey.Priority}:`,
    key: SearchFilterKey.Priority,
    label: "Priority",
    operators: PRIORITY_OPERATORS,
    valueSource: SearchSuggestionSource.Static,
    staticValues: PRIORITY_VALUES,
  },
  {
    prefix: `${SearchFilterKey.Project}:`,
    key: SearchFilterKey.Project,
    label: "Project",
    operators: PROJECT_OPERATORS,
    valueSource: SearchSuggestionSource.Dynamic,
    dynamicEndpoint: "GET /projects",
  },
  {
    prefix: `${SearchFilterKey.Updated}:`,
    key: SearchFilterKey.Updated,
    label: "Updated",
    operators: UPDATED_OPERATORS,
    valueSource: SearchSuggestionSource.Static,
    staticValues: ["7d", "30d", "2026-01-01", "from..to"],
  },
];
