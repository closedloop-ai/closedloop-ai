import type { AgentComponentQueryFilters } from "@repo/api/src/types/agent-component";
import {
  PLUGIN_CHILD_KINDS_SQL_LIST,
  toCanonicalIso,
} from "../database/db-helpers.js";
import {
  allOrNothingCanonicalSortSql,
  canonicalRankingKeySql,
} from "../database/session-timestamp-form.js";

export const PLUGIN_CHILD_IDENTITY_SQL =
  "ac.component_kind = acsu.component_kind AND lower(trim(COALESCE(ac.component_key, ''))) = lower(trim(COALESCE(acsu.component_key, '')))";
export const PLUGIN_CHILD_OWNER_SQL =
  "(acsu.agent_component_id IS NULL OR ac.id = acsu.agent_component_id)";

const USAGE_ALIAS = "acsu";

const USAGE_FIRST_INVOKED_AT = "first_invoked_at";
const USAGE_LAST_INVOKED_AT = "last_invoked_at";

export const FIRST_INVOKED_SORT = sortColumn(USAGE_FIRST_INVOKED_AT);
export const LAST_INVOKED_SORT = sortColumn(USAGE_LAST_INVOKED_AT);

export const BOTH_INVOKED_BOUNDS = [
  USAGE_FIRST_INVOKED_AT,
  USAGE_LAST_INVOKED_AT,
] as const;

const USAGE_NORMALIZED_KEY_SQL = "lower(trim(COALESCE(component_key, '')))";

const USAGE_IDENTITY_PARTITION_SQL = `PARTITION BY component_kind, ${USAGE_NORMALIZED_KEY_SQL}`;

const USAGE_VERSION_IDENTITY_PARTITION_SQL = `${USAGE_IDENTITY_PARTITION_SQL}, component_version_hash`;

export const BETWEEN_GROUP_RANKING_WINDOW_SQL = "";

type UsageRecencyRankedSourceOptions = {
  fromSql: string;
  partitionSql: string;
  rankedColumns?: readonly string[];
  extraProjectionSql?: string;
};

export function usageRecencyRankedSource({
  fromSql,
  partitionSql,
  rankedColumns = [USAGE_LAST_INVOKED_AT],
  extraProjectionSql = "",
}: UsageRecencyRankedSourceOptions): string {
  const canonicalProjections = rankedColumns
    .map(
      (column) =>
        `,\n          ${canonicalRankingKeySql(`${USAGE_ALIAS}.${column}`)} AS ${canonicalColumn(column)}`
    )
    .join("");
  const sortProjections = rankedColumns
    .map(
      (column) =>
        `,\n        ${allOrNothingCanonicalSortSql(canonicalColumn(column), column, partitionSql)} AS ${sortColumn(column)}`
    )
    .join("");
  return `(
      SELECT *${sortProjections}
      FROM (
        SELECT ${USAGE_ALIAS}.*${extraProjectionSql}${canonicalProjections}
        ${fromSql}
      )
    )`;
}

function canonicalColumn(column: string): string {
  return `canonical_${column}`;
}

function sortColumn(column: string): string {
  return `${column}_sort`;
}

export type UsageWindow = { start?: string; end?: string };

export type UsageQuery = { sql: string; params: string[] };

export function toUsageWindow(
  filters: AgentComponentQueryFilters
): UsageWindow {
  return { start: filters.startDate, end: filters.endDate };
}

export function hasUsageWindow(window: UsageWindow): boolean {
  return Boolean(window.start || window.end);
}

const USAGE_LAST_INVOKED_AT_IS_COMPARABLE = `acsu.last_invoked_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'`;

const USAGE_LAST_INVOKED_AT_INSTANT = `COALESCE(${canonicalRankingKeySql(
  `${USAGE_ALIAS}.${USAGE_LAST_INVOKED_AT}`
)}, ${USAGE_ALIAS}.${USAGE_LAST_INVOKED_AT})`;

export function usageWindowClause(window: UsageWindow): {
  conditions: string[];
  params: string[];
} {
  const conditions: string[] = [];
  const params: string[] = [];
  if (!hasUsageWindow(window)) {
    return { conditions, params };
  }
  conditions.push(USAGE_LAST_INVOKED_AT_IS_COMPARABLE);
  if (window.start) {
    conditions.push(`${USAGE_LAST_INVOKED_AT_INSTANT} >= ?`);
    params.push(toCanonicalIso(window.start));
  }
  if (window.end) {
    conditions.push(`${USAGE_LAST_INVOKED_AT_INSTANT} <= ?`);
    params.push(toCanonicalIso(window.end));
  }
  return { conditions, params };
}

function whereClause(conditions: string[]): string {
  return conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
}

function andClause(conditions: string[]): string {
  return conditions.map((condition) => `AND ${condition}`).join("\n    ");
}

export function usageAggregateSql(window: UsageWindow): UsageQuery {
  const { conditions, params } = usageWindowClause(window);
  return {
    sql: `SELECT
    component_kind AS component_kind,
    ${USAGE_NORMALIZED_KEY_SQL} AS component_key,
    -- FEA-3982 (whitlockk decision): group usage by the version hash it ran against
    -- so it attributes to the MATCHING fingerprint bucket, not every same-named
    -- version. The natural key pins one hash per (session, kind, key, branch), so
    -- this only splits groups that carried different hashes — the summed
    -- invocation totals and distinct-session counts are unchanged.
    component_version_hash AS component_version_hash,
    COALESCE(SUM(invocations), 0) AS invocations,
    COUNT(DISTINCT session_id) AS session_count,
    -- FEA-3310: real usage-recency for the "recently active" indicator, as its
    -- OWN column (never folded into last_seen_at). Mirrors the cloud reader's
    -- max usage lastInvokedAt (apps/api/app/agent-components/service.ts).
    -- ISS-7663: ranked on the sort key, not the raw bytes.
    -- last_invoked_at stays the BARE column beside the single MAX, which
    -- SQLite takes from the row that produced that max, so the fix changes WHICH
    -- row wins and not the text form the renderer receives.
    last_invoked_at AS last_invoked_at,
    MAX(${LAST_INVOKED_SORT}) AS ${LAST_INVOKED_SORT}
  FROM ${usageRecencyRankedSource({
    fromSql: `FROM agent_component_session_usage acsu
  ${whereClause(conditions)}`,
    partitionSql: USAGE_VERSION_IDENTITY_PARTITION_SQL,
  })}
  GROUP BY component_kind, ${USAGE_NORMALIZED_KEY_SQL}, component_version_hash`,
    params,
  };
}

export function usageSessionIdsSql(window: UsageWindow): UsageQuery {
  const { conditions, params } = usageWindowClause(window);
  return {
    sql: `SELECT
    acsu.component_kind AS component_kind,
    ${USAGE_NORMALIZED_KEY_SQL} AS component_key,
    acsu.component_version_hash AS component_version_hash,
    acsu.session_id AS session_id
  FROM agent_component_session_usage acsu
  ${whereClause(conditions)}
  GROUP BY acsu.component_kind, ${USAGE_NORMALIZED_KEY_SQL}, acsu.component_version_hash, acsu.session_id`,
    params,
  };
}

export function unresolvedUsageAggregateSql(window: UsageWindow): UsageQuery {
  const { conditions, params } = usageWindowClause(window);
  return {
    sql: `SELECT
    component_kind AS component_kind,
    ${USAGE_NORMALIZED_KEY_SQL} AS component_key,
    COALESCE(SUM(invocations), 0) AS invocations,
    COUNT(DISTINCT session_id) AS session_count,
    -- ISS-7663: the sort KEYS are projected here rather than a bare column
    -- beside a single aggregate, because this query carries three min/max
    -- aggregates (both bounds plus the harness collapse) and SQLite's
    -- bare-column rule applies only to a query holding exactly one. In legacy
    -- mode the key IS the raw column, so this is byte-identical to what
    -- shipped; in canonical mode it is the same INSTANT in canonical UTC, the
    -- form ISS-7449 settled on. Both bounds are consumed by the instant-wise
    -- minIso/maxIso cross-group fold below, never by a byte comparison.
    MIN(${FIRST_INVOKED_SORT}) AS first_seen_at,
    MAX(${LAST_INVOKED_SORT}) AS last_seen_at,
    -- Collapse the identity's harness the same way the cloud orphan-only path
    -- does (deriveOrphanHarness in apps/api/app/agent-components/service.ts):
    -- a mixed claude+codex identity is the contract value 'both', never a
    -- lexicographic MAX (which would return 'codex' and hide the claude usage
    -- from a harness filter). NULL only when every row left the harness unset,
    -- which toHarness then coerces to the 'claude' default. When two ASCII-SQL
    -- groups re-fold to one JS slug (non-ASCII case variants), the JS fold
    -- re-derives 'both' across them (see foldUnresolvedUsage).
    CASE
      WHEN COUNT(DISTINCT harness)
        FILTER (WHERE harness IS NOT NULL) > 1 THEN 'both'
      ELSE MAX(harness)
    END AS harness,
    -- ISS-14341: the distinct harnesses behind a 'both', so a single-harness
    -- facet matches it only for the harnesses it ran in.
    GROUP_CONCAT(DISTINCT harness) AS harness_set
  FROM ${usageRecencyRankedSource({
    fromSql: `FROM agent_component_session_usage acsu
  ${whereClause(conditions)}`,
    partitionSql: USAGE_IDENTITY_PARTITION_SQL,
    rankedColumns: BOTH_INVOKED_BOUNDS,
  })}
  GROUP BY component_kind, ${USAGE_NORMALIZED_KEY_SQL}`,
    params,
  };
}

export function pluginUsageSql(window: UsageWindow): UsageQuery {
  const { conditions, params } = usageWindowClause(window);
  return {
    sql: `SELECT
    pack_id AS pack_id,
    COALESCE(SUM(invocations), 0) AS invocations,
    COUNT(DISTINCT session_id) AS session_count,
    -- FEA-3310: max child-usage recency, rolled up so a plugin's real
    -- last-invocation time reflects its most recently used child. ISS-7663:
    -- ranked on the sort key, with the bare column beside the single MAX.
    last_invoked_at AS last_invoked_at,
    MAX(${LAST_INVOKED_SORT}) AS ${LAST_INVOKED_SORT}
  FROM ${usageRecencyRankedSource({
    partitionSql: "PARTITION BY pack_id",
    extraProjectionSql: ",\n          ac.pack_id AS pack_id",
    fromSql: `FROM agent_component_session_usage acsu
  INNER JOIN agent_components ac
    ON ${PLUGIN_CHILD_IDENTITY_SQL}
  WHERE ac.pack_id IS NOT NULL
    AND ac.component_key IS NOT NULL
    -- ISS-6180: roll up only LIVE inventory children — the same
    -- uninstalled_at IS NULL scope INVENTORY_SELECT and every sibling inventory
    -- read apply. Scanners TOMBSTONE rather than delete (mcp-discovery.ts stamps
    -- uninstalled_at on mcp rows, a plugin child kind since ISS-6094) and
    -- nothing clears the child's pack_id, so without this an uninstalled child's
    -- invocations keep rolling into its plugin's total while the SAME usage also
    -- surfaces as a standalone "unresolved" row (that lane anti-joins the LIVE
    -- inventory slug set, which a tombstoned row has left) — one invocation
    -- rendered twice in one response, which ISS-5534's sumDedupedInvocations
    -- cannot suppress because an unresolved row carries no packIds for its
    -- exact-intersection test to match. Mirrors the cloud twin's
    -- uninstalledAt: null child-inventory scope
    -- (apps/api/app/agent-components/plugin-child-usage.ts).
    AND ac.uninstalled_at IS NULL
    -- ISS-6180 (whitlockk review): the natural-key join is the FALLBACK, not the
    -- authority. acsu.agent_component_id names the exact inventory row the writer
    -- linked, so when a usage row carries one, that row is its only legal match —
    -- otherwise a STALE link joins whatever now shares its (kind, key). The link
    -- goes stale because relinkInvocationRows only re-runs for RE-DERIVED
    -- sessions: a child linked while it was the identity's only install keeps
    -- that FK after the install is uninstalled (tombstoned) or joined by a second
    -- install, and the fold would then credit the plugin through a row the writer
    -- never pointed at. Restricting the fallback to null-FK rows leaves the
    -- FEA-3239 case-fold intact for exactly the rows that need it (usage that was
    -- never linked), and is a WHERE guard rather than an OR join condition so
    -- idx_acsu_kind_key stays eligible.
    --
    -- NOT fixed here, and not in ISS-6180's scope: relinkInvocationRows writes a
    -- NULL local_component_id whenever a (kind, key) matches more than one
    -- inventory row (match_count <> 1 => ELSE NULL), and that column is what the
    -- rebuild copies into agent_component_id. So a FRESHLY re-derived session
    -- whose child is installed at two scopes still takes the fallback arm, still
    -- joins both live rows, and still doubles SUM(acsu.invocations). That
    -- duplicate-install multiplication predates this change and needs its own
    -- ticket -- a distinct-install join, not an FK guard.
    AND ${PLUGIN_CHILD_OWNER_SQL}
    AND ac.component_kind IN (${PLUGIN_CHILD_KINDS_SQL_LIST})
    ${andClause(conditions)}`,
  })}
  GROUP BY pack_id`,
    params,
  };
}

export function pluginUsageSessionIdsSql(window: UsageWindow): UsageQuery {
  const { conditions, params } = usageWindowClause(window);
  return {
    sql: `SELECT
    ac.pack_id AS pack_id,
    acsu.session_id AS session_id
  FROM agent_component_session_usage acsu
  INNER JOIN agent_components ac
    ON ${PLUGIN_CHILD_IDENTITY_SQL}
  WHERE ac.pack_id IS NOT NULL
    AND ac.component_key IS NOT NULL
    -- Live-inventory scope, for the reason spelled out in pluginUsageSql: a
    -- tombstoned child must not contribute the sessions its plugin's LOC/$ is
    -- computed over either, or the metric disagrees with the rollup it divides.
    AND ac.uninstalled_at IS NULL
    -- Authoritative-FK guard, for the reason spelled out in pluginUsageSql. The
    -- session set must come from the same matches the invocation total did.
    AND ${PLUGIN_CHILD_OWNER_SQL}
    AND ac.component_kind IN (${PLUGIN_CHILD_KINDS_SQL_LIST})
    ${andClause(conditions)}
  GROUP BY ac.pack_id, acsu.session_id`,
    params,
  };
}

export type PluginUsageSessionIdRow = {
  pack_id: string;
  session_id: string;
};

export const PLUGIN_USAGE_SESSIONS_SQL = `SELECT
    session_id AS session_id,
    COALESCE(SUM(invocations), 0) AS invocation_count
  FROM ${usageRecencyRankedSource({
    partitionSql: BETWEEN_GROUP_RANKING_WINDOW_SQL,
    fromSql: `FROM agent_component_session_usage acsu
  INNER JOIN agent_components ac
    ON ${PLUGIN_CHILD_IDENTITY_SQL}
  WHERE ac.pack_id = ?
    AND ac.component_key IS NOT NULL
    -- Live-inventory scope, for the reason spelled out in pluginUsageSql: the
    -- detail's per-session breakdown must come from the SAME children the list's
    -- rolled-up total did, or detail and list contradict each other.
    AND ac.uninstalled_at IS NULL
    -- Authoritative-FK guard, for the reason spelled out in pluginUsageSql. The
    -- per-session breakdown must be built from the same matches the total was.
    AND ${PLUGIN_CHILD_OWNER_SQL}
    AND ac.component_kind IN (${PLUGIN_CHILD_KINDS_SQL_LIST})`,
  })}
  GROUP BY session_id
  ORDER BY MAX(${LAST_INVOKED_SORT}) DESC, session_id ASC`;

export type UsageAggregateRow = {
  component_kind: string;
  component_key: string;
  component_version_hash: string | null;
  invocations: bigint | number | null;
  session_count: bigint | number | null;
  last_invoked_at: string | null;
  last_invoked_at_sort: string | null;
};

export type PluginUsageRow = {
  pack_id: string;
  invocations: bigint | number | null;
  session_count: bigint | number | null;
  last_invoked_at: string | null;
  last_invoked_at_sort: string | null;
};
