type ApportionSpec = {
  source: string;
  partition: readonly string[];
  total: string;
  weight: string;
  tieBreak: readonly string[];
};

export function apportionCte(name: string, spec: ApportionSpec): string {
  const partition =
    spec.partition.length === 0
      ? ""
      : `PARTITION BY ${spec.partition.join(", ")}`;
  const tieBreak = spec.tieBreak.map((column) => `${column} COLLATE "C"`);
  return `
    ${name} AS (
      SELECT ranked.*,
             ranked.ap_floor
               + CASE WHEN ranked.ap_rank <= ranked.ap_leftover THEN 1 ELSE 0 END
               AS share
      FROM (
        SELECT sized.*,
               ${spec.total} - SUM(sized.ap_floor) OVER (${partition})
                 AS ap_leftover,
               ROW_NUMBER() OVER (${partition}
                 ORDER BY sized.ap_residue DESC, ${tieBreak.join(", ")})
                 AS ap_rank
        FROM (
          SELECT weighted.*,
                 div(${spec.total} * ${spec.weight}, weighted.ap_weight_sum)
                   AS ap_floor,
                 mod(${spec.total} * ${spec.weight}, weighted.ap_weight_sum)
                   AS ap_residue
          FROM (
            SELECT source_rows.*,
                   NULLIF(SUM(${spec.weight}) OVER (${partition}), 0)
                     AS ap_weight_sum
            FROM ${spec.source} AS source_rows
          ) AS weighted
        ) AS sized
      ) AS ranked
    )
  `;
}
