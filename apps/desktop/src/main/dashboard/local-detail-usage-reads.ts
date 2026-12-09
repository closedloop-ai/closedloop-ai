import {
  BETWEEN_GROUP_RANKING_WINDOW_SQL,
  LAST_INVOKED_SORT,
  type PluginUsageRow,
  pluginUsageSql,
  type UsageAggregateRow,
  usageRecencyRankedSource,
} from "./agent-components-usage-sql.js";
import type { AgentComponentsReadPrisma } from "./shared-agent-components-api.js";

export type DetailUsageSessionRow = {
  session_id: string;
  invocation_count: bigint | number | null;
  component_version_hash: string | null;
};

export type DetailUsageReadScope = {
  kind: string;
  usageKeyIn: { clause: string; params: string[] };
  isPlugin: boolean;
};

export type DetailUsageRows = {
  usageRows: UsageAggregateRow[];
  pluginRows: PluginUsageRow[];
  usageSessionRows: DetailUsageSessionRow[];
};

export function loadLocalDetailUsageRows(
  prisma: AgentComponentsReadPrisma,
  { kind, usageKeyIn, isPlugin }: DetailUsageReadScope
): Promise<DetailUsageRows> {
  const aggregate = prisma.client.$queryRawUnsafe<UsageAggregateRow[]>(
    `SELECT component_kind,
          COALESCE(SUM(invocations), 0) AS invocations,
          COUNT(DISTINCT session_id) AS session_count,
          -- ISS-7663: bare column beside the single MAX over the sort key, so
          -- the detail's lastInvokedAt is the latest INSTANT and keeps the
          -- text form the list's own aggregate returns.
          last_invoked_at AS last_invoked_at,
          MAX(${LAST_INVOKED_SORT}) AS ${LAST_INVOKED_SORT}
        FROM ${usageRecencyRankedSource({
          partitionSql: "PARTITION BY component_kind",
          fromSql: `FROM agent_component_session_usage acsu
        WHERE component_kind = ?
          AND ${usageKeyIn.clause}`,
        })}
        GROUP BY component_kind`,
    kind,
    ...usageKeyIn.params
  );

  const plugin = isPlugin
    ? prisma.client.$queryRawUnsafe<PluginUsageRow[]>(pluginUsageSql({}).sql)
    : Promise.resolve<PluginUsageRow[]>([]);

  const sessions = prisma.client.$queryRawUnsafe<DetailUsageSessionRow[]>(
    `SELECT session_id, COALESCE(SUM(invocations), 0) AS invocation_count,
              MAX(component_version_hash) AS component_version_hash
        FROM ${usageRecencyRankedSource({
          partitionSql: BETWEEN_GROUP_RANKING_WINDOW_SQL,
          fromSql: `FROM agent_component_session_usage acsu
        WHERE component_kind = ?
          AND ${usageKeyIn.clause}`,
        })}
        GROUP BY session_id
        ORDER BY MAX(${LAST_INVOKED_SORT}) DESC, session_id ASC`,
    kind,
    ...usageKeyIn.params
  );

  return Promise.all([aggregate, plugin, sessions]).then(
    ([usageRows, pluginRows, usageSessionRows]) => ({
      usageRows,
      pluginRows,
      usageSessionRows,
    })
  );
}
