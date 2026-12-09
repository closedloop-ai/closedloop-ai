import {
  HEADLESS_ENTRYPOINT_PREFIXES,
  HEADLESS_ENTRYPOINT_TOKENS,
  HEADLESS_PERMISSION_MODES,
} from "@repo/lib/session-trace/headless";

export function headlessMetadataSql(col: string): string {
  const sqlLiteral = (value: string) => `'${value.replaceAll("'", "''")}'`;
  const inList = (values: readonly string[]) =>
    values.map(sqlLiteral).join(", ");
  const entrypointPrefixLike = HEADLESS_ENTRYPOINT_PREFIXES.map(
    (prefix) =>
      `lower(json_extract(${col}, '$.entrypoint')) LIKE ${sqlLiteral(`${prefix.toLowerCase()}%`)}`
  );
  const entrypointTokenLike = HEADLESS_ENTRYPOINT_TOKENS.map(
    (token) =>
      `lower(json_extract(${col}, '$.entrypoint')) LIKE ${sqlLiteral(`%${token.toLowerCase()}%`)}`
  );
  const conditions = [
    ...entrypointPrefixLike,
    ...entrypointTokenLike,
    `json_extract(${col}, '$.permissionMode') IN (${inList(HEADLESS_PERMISSION_MODES)})`,
  ];
  return `(${conditions.join(" OR ")})`;
}

export function transcriptAssistantTurnsSql(col: string): string {
  return `CASE WHEN json_valid(${col})
              THEN CASE WHEN ${validCountPredicateSql(col, "$.assistantMessages")}
                        THEN json_extract(${col}, '$.assistantMessages')
                        ELSE NULL END
              ELSE NULL END`;
}

export function transcriptHumanTurnsSql(col: string): string {
  return `CASE WHEN json_valid(${col})
              THEN CASE WHEN ${validCountPredicateSql(col, "$.userMessages")}
                        THEN json_extract(${col}, '$.userMessages')
                        WHEN json_type(${col}, '$.messages') = 'array'
                        THEN (SELECT COUNT(*)
                              FROM json_each(${col}, '$.messages') AS m
                              WHERE CASE WHEN m.type = 'object'
                                         THEN json_extract(m.value, '$.role') = 'human'
                                              AND json_type(m.value, '$.isForkReplayed') IS NOT 'true'
                                         ELSE 0 END)
                        ELSE NULL END
              ELSE NULL END`;
}

const MAX_MEASURED_COUNT = Number.MAX_SAFE_INTEGER;

function validCountPredicateSql(col: string, path: string): string {
  return `json_type(${col}, '${path}') = 'integer'
                   AND json_extract(${col}, '${path}') BETWEEN 0 AND ${MAX_MEASURED_COUNT}`;
}

export const ANALYTICS_EVENT_ERROR_PREDICATE =
  "(lower({col}) LIKE '%error%' OR lower({col}) LIKE '%fail%')";

export function analyticsIsoMsExpr(col: string): string {
  return (
    `(CASE WHEN ${col} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z' ` +
    `THEN CAST(strftime('%s', ${col}) AS INTEGER) * 1000 + CAST(substr(${col}, 21, 3) AS INTEGER) ` +
    "ELSE 0 END)"
  );
}
