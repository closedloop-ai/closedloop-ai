import { sessionCostIsNumeric } from "@repo/api/src/agent-session-filters";
import { priorityRankOrNull } from "@repo/api/src/types/assigned-tree-sort";
import {
  compareListQueryText,
  ListQueryTextOrdering,
} from "@repo/api/src/types/list-query-ordering-semantics";
import {
  resolveSessionDurationLifecycle,
  SessionDurationLifecycle,
} from "@repo/api/src/types/session-status";
import {
  compareSessionSortIdentityDescending,
  sessionStatusLabelRank,
} from "@repo/api/src/types/session-status-root-order";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import {
  getOrgDirectorySnapshot,
  resolveOwner,
} from "./org-directory-cache.js";
import { parseSessionDate } from "./session-instant.js";
import { sessionRepositoryName } from "./session-repository-facet.js";
import {
  isLocalSessionSortColumn,
  LocalSessionSortColumn,
  type SessionSortRuleEntry,
  sessionOrderingRules,
} from "./session-sort-columns.js";
import {
  localSubstantiveCounts,
  sumTokenUsage,
} from "./session-usage-totals.js";
import { resolveDisplayedSharedSessionStatus } from "./shared-agent-session-status.js";
import type { SanitizedQuery } from "./shared-agent-sessions-query.js";
import { displayUserName } from "./user-display-name.js";

export type SessionSortKey =
  | string
  | number
  | { nullsLast: string | number | null }
  | {
      statusLabelRank: number | null;
      computeTargetId: string | null;
      externalSessionId: string;
    };

export type SessionSortKeys = readonly SessionSortKey[];

export function sortSyncedSessions(
  sessions: SyncedAgentSession[],
  query: SanitizedQuery,
  computeTargetId: string | null = null
): SyncedAgentSession[] {
  const order = sessionSortOrder(query);
  if (!order) {
    return sessions;
  }
  const decorated = sessions.map((session, index) => ({
    session,
    index,
    keys: order.keyFor(session, computeTargetId),
  }));
  decorated.sort((a, b) => order.compare(a.keys, b.keys) || a.index - b.index);
  return decorated.map((entry) => entry.session);
}

export type SessionSortOrder = {
  keyFor: (
    session: SyncedAgentSession,
    computeTargetId?: string | null
  ) => SessionSortKeys;
  compare: (a: SessionSortKeys | null, b: SessionSortKeys | null) => number;
};

export function sessionSortOrder(
  query: SanitizedQuery
): SessionSortOrder | null {
  const rules = sessionOrderingRules(query.sortRules);
  if (rules.length === 0) {
    return null;
  }
  return {
    keyFor: (session, computeTargetId = null) =>
      rules.map((rule) =>
        sessionSortKey(
          session,
          isLocalSessionSortColumn(rule.column)
            ? rule.column
            : LocalSessionSortColumn.Started,
          computeTargetId
        )
      ),
    compare: (a, b) => compareSessionSortKeys(rules, a, b),
  };
}

function compareSessionSortKeys(
  rules: readonly SessionSortRuleEntry[],
  a: SessionSortKeys | null,
  b: SessionSortKeys | null
): number {
  if (a === null || b === null) {
    return 0;
  }
  for (const [index, rule] of rules.entries()) {
    const left = a[index];
    const right = b[index];
    const byRule =
      left === undefined || right === undefined
        ? 0
        : compareDecoratedKeys(
            left,
            right,
            rule.dir,
            rule.dir === "asc" ? 1 : -1
          );
    if (byRule !== 0) {
      return byRule;
    }
  }
  const statusIndex = rules.findIndex(
    (rule) => rule.column === LocalSessionSortColumn.Status
  );
  const left = a[statusIndex];
  const right = b[statusIndex];
  return left !== undefined &&
    right !== undefined &&
    isStatusLabelSortKey(left) &&
    isStatusLabelSortKey(right)
    ? compareSessionSortIdentityDescending(left, right)
    : 0;
}

export function compareNullsLast(
  a: string | number | null,
  b: string | number | null,
  dir: "asc" | "desc"
): number {
  if (a === null && b === null) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  const cmp =
    typeof a === "number" && typeof b === "number"
      ? a - b
      : compareCollated(String(a), String(b));
  return dir === "asc" ? cmp : -cmp;
}

export function compareOwnerName(
  a: string | null,
  b: string | null,
  dir: "asc" | "desc"
): number {
  return compareNullsLast(a, b, dir);
}

export function sessionDurationMs(
  session: SyncedAgentSession,
  nowMs: number = Date.now()
): number | null {
  const started = parseSessionDate(session.startedAt).getTime();
  if (Number.isNaN(started)) {
    return null;
  }
  const end = resolveDurationEndMs(session, nowMs);
  if (end === null) {
    return null;
  }
  const span = end - started;
  return span > 0 ? span : null;
}

function resolveDurationEndMs(
  session: SyncedAgentSession,
  nowMs: number
): number | null {
  if (
    resolveSessionDurationLifecycle(
      resolveDisplayedSharedSessionStatus(session, new Date(nowMs))
    ) === SessionDurationLifecycle.Running
  ) {
    return nowMs;
  }
  const endedAt = session.endedAt
    ? parseSessionDate(session.endedAt).getTime()
    : null;
  return endedAt !== null && !Number.isNaN(endedAt) ? endedAt : null;
}

function compareDecoratedKeys(
  a: SessionSortKey,
  b: SessionSortKey,
  dir: "asc" | "desc",
  factor: number
): number {
  if (isStatusLabelSortKey(a) && isStatusLabelSortKey(b)) {
    return compareNullsLast(a.statusLabelRank, b.statusLabelRank, dir);
  }
  if (isNullsLastSortKey(a) && isNullsLastSortKey(b)) {
    return compareNullsLast(a.nullsLast, b.nullsLast, dir);
  }
  return compareSortKeys(a, b) * factor;
}

function sessionSortKey(
  session: SyncedAgentSession,
  column: LocalSessionSortColumn,
  computeTargetId: string | null = null
): SessionSortKey {
  switch (column) {
    case LocalSessionSortColumn.Status:
      return {
        statusLabelRank: sessionStatusLabelRank(session.status),
        computeTargetId,
        externalSessionId: session.externalSessionId,
      };
    case LocalSessionSortColumn.Repo:
      return { nullsLast: sessionRepositoryName(session) };
    case LocalSessionSortColumn.Harness:
      return session.harness ?? "";
    case LocalSessionSortColumn.Model:
      return { nullsLast: session.model ?? null };
    case LocalSessionSortColumn.User:
      return { nullsLast: ownerSortKey(session.userId ?? null) };
    case LocalSessionSortColumn.Cost:
      return { nullsLast: sessionDisplayedCost(session) };
    case LocalSessionSortColumn.Priority:
      return { nullsLast: priorityRankOrNull(session.priority ?? null) };
    case LocalSessionSortColumn.Autonomy:
      return { nullsLast: session.autonomy ?? null };
    case LocalSessionSortColumn.Duration:
      return { nullsLast: sessionDurationMs(session) };
    case LocalSessionSortColumn.Updated:
      return parseSessionDate(session.updatedAt).getTime();
    case LocalSessionSortColumn.LastActivity:
      return parseSessionDate(
        session.lastActivityAt ?? session.startedAt
      ).getTime();
    case LocalSessionSortColumn.Started:
      return parseSessionDate(session.startedAt).getTime();
    default: {
      const unhandled: never = column;
      throw new Error(`no session sort key for ${String(unhandled)}`);
    }
  }
}

function compareSortKeys(a: SessionSortKey, b: SessionSortKey): number {
  if (typeof a === "string" && typeof b === "string") {
    return compareCollated(a, b);
  }
  if (typeof a === "number" && typeof b === "number") {
    return a - b;
  }
  return 0;
}

function isNullsLastSortKey(
  key: SessionSortKey
): key is { nullsLast: string | number | null } {
  return typeof key === "object" && "nullsLast" in key;
}

function isStatusLabelSortKey(key: SessionSortKey): key is {
  statusLabelRank: number | null;
  computeTargetId: string | null;
  externalSessionId: string;
} {
  return typeof key === "object" && "statusLabelRank" in key;
}

export function ownerSortKey(userId: string | null): string | null {
  const owner = resolveOwner(userId, getOrgDirectorySnapshot());
  if (!owner) {
    return null;
  }
  return displayUserName(owner).toLowerCase();
}

function compareCollated(a: string, b: string): number {
  return compareListQueryText(a, b, ListQueryTextOrdering.Collated);
}

function sessionDisplayedCost(session: SyncedAgentSession): number | null {
  const cost = sumTokenUsage(session).estimatedCost;
  const numeric = sessionCostIsNumeric({
    estimatedCost: cost,
    billingMode: session.billingMode ?? null,
    ...localSubstantiveCounts(session),
  });
  return numeric ? cost : null;
}
