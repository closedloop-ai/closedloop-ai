import type { SessionQuality } from "@repo/api/src/agent-session-filters";
import { parseSessionSortRule } from "@repo/api/src/types/agent-session-sort";
import {
  PRIORITY_FILTER_VALUES,
  type PriorityFilterValue,
} from "@repo/api/src/types/priority-filter";
import { DESKTOP_SESSION_LIST_QUERY_CAPABILITY } from "@repo/api/src/types/session-list-query-capabilities";
import type { SessionDateWindowField } from "../../shared/session-date-window-contract.js";
import type { SharedAgentSessionsQuery } from "../../shared/shared-agent-sessions-contract.js";
import {
  parseSessionGroupPredicate,
  type SessionGroupPredicate,
} from "./session-list-group-key.js";
import { coerceSessionQuality } from "./session-quality-query.js";
import {
  isLocalSessionSortColumn,
  type SessionSortRuleEntry,
} from "./session-sort-columns.js";
import {
  clampLimit,
  clampOffset,
} from "./shared-agent-sessions-list-bounds.js";

export class SharedAgentSessionsInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SharedAgentSessionsInputError";
  }
}

export type SanitizedQuery = {
  componentSlug?: string;
  componentSessionIds?: readonly string[];
  startDate: Date | null;
  endDate: Date | null;
  dateWindowField: SessionDateWindowField;
  completedAfter: Date | null;
  harness: string | null;
  status: string | null;
  statuses: string[];
  userId: string | null;
  userIds: string[];
  scopeUnsatisfiable: boolean;
  repositories: string[];
  harnesses: string[];
  models: string[];
  autonomyTiers: string[];
  costBuckets: string[];
  changePresence: string[];
  prAssociation: string[];
  priorities: PriorityFilterValue[];
  quality: SessionQuality;
  search: string | null;
  countOnly: boolean;
  limit: number;
  offset: number;
  sortBy: string | null;
  sortDir: "asc" | "desc";
  sortRules: readonly SessionSortRuleEntry[];
  hasUnsupportedCloudFilter: boolean;
  group: SessionGroupPredicate | null;
};

export function sanitizeQuery(
  query: SharedAgentSessionsQuery,
  dateWindowField: SessionDateWindowField
): SanitizedQuery {
  if (query.listQuery !== undefined) {
    throw new SharedAgentSessionsInputError(
      "listQuery reached the read without being lowered"
    );
  }
  const scope = resolveUserScope(
    coerceOptionalString(query.userId),
    coerceStringArray(query.userIds)
  );
  const sortRules = resolveSortRules(query);
  const [lead] = sortRules;
  return {
    ...(query.componentSlug ? { componentSlug: query.componentSlug } : {}),
    startDate: parseOptionalDate(query.startDate, "startDate"),
    endDate: parseOptionalDate(query.endDate, "endDate"),
    dateWindowField,
    completedAfter: parseOptionalDate(query.completedAfter, "completedAfter"),
    harness: coerceOptionalString(query.harness),
    status: coerceOptionalString(query.status),
    statuses: coerceStringArray(query.statuses),
    userId: scope.userId,
    userIds: scope.userIds,
    scopeUnsatisfiable: scope.unsatisfiable,
    repositories: coerceStringArray(query.repositories),
    harnesses: coerceStringArray(query.harnesses),
    models: coerceStringArray(query.models),
    autonomyTiers: coerceStringArray(query.autonomyTiers),
    costBuckets: coerceStringArray(query.costBuckets),
    changePresence: coerceStringArray(query.changePresence),
    prAssociation: coerceStringArray(query.prAssociation),
    priorities: coercePriorityFilterValues(query.priorities),
    quality: coerceSessionQuality(query.quality),
    search: coerceOptionalString(query.search),
    countOnly: query.countOnly === true,
    limit: clampLimit(query.limit),
    offset: clampOffset(query.offset),
    sortBy: lead?.column ?? null,
    sortDir: lead?.dir ?? "desc",
    sortRules,
    hasUnsupportedCloudFilter: hasUnsupportedCloudFilter(query),
    group: resolveGroup(query.group),
  };
}

function resolveGroup(value: unknown): SessionGroupPredicate | null {
  const group = parseSessionGroupPredicate(value);
  if (group === undefined) {
    throw new SharedAgentSessionsInputError(
      "group names no group the local session source can read"
    );
  }
  return group;
}

export function coerceStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of value) {
    const text = coerceNonEmptyString(entry);
    if (text && !seen.has(text)) {
      seen.add(text);
      result.push(text);
    }
  }
  return result;
}

function resolveUserScope(
  scopedUserId: string | null,
  facetUserIds: string[]
): { userId: string | null; userIds: string[]; unsatisfiable: boolean } {
  if (!scopedUserId) {
    return { userId: null, userIds: facetUserIds, unsatisfiable: false };
  }
  if (facetUserIds.length > 0 && !facetUserIds.includes(scopedUserId)) {
    return { userId: null, userIds: [], unsatisfiable: true };
  }
  return { userId: scopedUserId, userIds: [], unsatisfiable: false };
}

function hasUnsupportedCloudFilter(query: SharedAgentSessionsQuery): boolean {
  return Boolean(
    coerceOptionalString(query.teamId) || coerceOptionalString(query.projectId)
  );
}

export function parseOptionalDate(
  value: unknown,
  fieldName: string
): Date | null {
  const text = coerceOptionalString(value);
  if (!text) {
    return null;
  }
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    throw new SharedAgentSessionsInputError(
      `${fieldName} must be a valid date`
    );
  }
  return date;
}

export function coerceOptionalString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function coerceNonEmptyString(value: unknown): string | null {
  return coerceOptionalString(value);
}

export function sanitizeIds(
  ids: readonly unknown[],
  options: { limit: number | null }
): string[] {
  const seen = new Set<string>();
  const sanitized: string[] = [];
  for (const value of ids) {
    const id = coerceNonEmptyString(value);
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    sanitized.push(id);
    if (options.limit !== null && sanitized.length >= options.limit) {
      break;
    }
  }
  return sanitized;
}

function resolveSortRules(
  query: SharedAgentSessionsQuery
): SessionSortRuleEntry[] {
  const rules = parseSortRules(query.sorts);
  if (rules.length > DESKTOP_SESSION_LIST_QUERY_CAPABILITY.maxSortRules) {
    throw new SharedAgentSessionsInputError(
      `sorts asked for ${rules.length} ordered rules; the local session source applies ${DESKTOP_SESSION_LIST_QUERY_CAPABILITY.maxSortRules}`
    );
  }
  if (rules.length > 0) {
    return rules;
  }
  const sortBy = coerceOptionalString(query.sortBy);
  return sortBy === null
    ? []
    : [{ column: sortBy, dir: query.sortDir === "asc" ? "asc" : "desc" }];
}

function parseSortRules(value: unknown): SessionSortRuleEntry[] {
  const entries = sortRuleEntries(value);
  const rules: SessionSortRuleEntry[] = [];
  for (const entry of entries) {
    const rule = toSortRule(entry);
    if (rules.some((existing) => existing.column === rule.column)) {
      continue;
    }
    rules.push(rule);
  }
  return rules;
}

function sortRuleEntries(value: unknown): readonly unknown[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new SharedAgentSessionsInputError(
      "sorts is not a list of <column>:<dir> rules"
    );
  }
  if (value.length > MAX_SORT_RULE_ENTRIES) {
    throw new SharedAgentSessionsInputError(
      `sorts carries more than ${MAX_SORT_RULE_ENTRIES} entries`
    );
  }
  return value;
}

function toSortRule(entry: unknown): SessionSortRuleEntry {
  const parts =
    typeof entry === "string" ? parseSessionSortRule(entry.trim()) : null;
  if (!parts) {
    throw new SharedAgentSessionsInputError(
      "a sorts entry is not a <column>:<dir> rule"
    );
  }
  if (parts.dir !== "asc" && parts.dir !== "desc") {
    throw new SharedAgentSessionsInputError(
      "a sorts entry names a direction that is not asc or desc"
    );
  }
  if (!isLocalSessionSortColumn(parts.column)) {
    throw new SharedAgentSessionsInputError(
      "a sorts entry names a column the local session source cannot order by"
    );
  }
  return { column: parts.column, dir: parts.dir };
}

const MAX_SORT_RULE_ENTRIES = 32;

function coercePriorityFilterValues(value: unknown): PriorityFilterValue[] {
  if (value === undefined) {
    return [];
  }
  if (!(Array.isArray(value) && value.every(isPriorityFilterValue))) {
    throw new SharedAgentSessionsInputError(
      "priorities is not a list of priority filter values"
    );
  }
  return [...new Set(value)];
}

function isPriorityFilterValue(value: unknown): value is PriorityFilterValue {
  return PRIORITY_FILTER_VALUES.some((member) => member === value);
}
