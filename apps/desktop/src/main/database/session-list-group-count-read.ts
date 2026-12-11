import { SessionListField } from "@repo/api/src/types/list-query-fields";
import type {
  SessionGroupValueCount,
  SessionListGroupCountRequest,
} from "../agent-sync/agent-session-read-model.js";
import type { LocalSessionGroupField } from "../session/session-list-group-key.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { buildListCursorFilterClause } from "./session-aggregate-filters.js";
import { readListCursorSelection } from "./session-list-cursor-read.js";

export function countSqliteSessionGroups(
  prisma: DesktopPrisma,
  request: SessionListGroupCountRequest
): Promise<SessionGroupValueCount[]> {
  const value = GROUP_FIELD_COLUMN[request.groupBy];
  const subvalue =
    request.secondaryGroupBy === undefined
      ? null
      : GROUP_FIELD_COLUMN[request.secondaryGroupBy];
  return readListCursorSelection(
    prisma,
    request,
    async (snapshot, scopedRequest) => {
      const { clause, params } = buildListCursorFilterClause(scopedRequest);
      const rows = await snapshot.$queryRawUnsafe<
        {
          value: string | null;
          subvalue: string | null;
          count: number | bigint;
        }[]
      >(
        `SELECT ${value} AS value, ${subvalue ?? "NULL"} AS subvalue,
          COUNT(*) AS count
        FROM sessions s
        ${clause}
        GROUP BY ${subvalue === null ? value : `${value}, ${subvalue}`}`,
        ...params
      );
      return rows.map((row) => ({
        value: row.value,
        subvalue: row.subvalue,
        count: Number(row.count),
      }));
    }
  );
}

const GROUP_FIELD_COLUMN = {
  [SessionListField.Status]: "s.status",
  [SessionListField.User]: "s.user_id",
  [SessionListField.Harness]: "s.harness",
  [SessionListField.Model]: "s.model",
  [SessionListField.Priority]: "s.priority",
} as const satisfies Record<LocalSessionGroupField, string>;
