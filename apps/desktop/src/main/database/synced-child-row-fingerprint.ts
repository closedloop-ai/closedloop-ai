export type FingerprintQueryable = {
  $queryRawUnsafe: <T>(query: string, ...values: unknown[]) => Promise<T>;
};

const UNSUPPORTED_FEATURE_MARKERS = [
  "no such function",
  'near "order"',
  "syntax error",
] as const;

export function isUnsupportedFeatureError(error: unknown): boolean {
  const message = (
    error instanceof Error ? error.message : String(error)
  ).toLowerCase();
  return UNSUPPORTED_FEATURE_MARKERS.some((marker) => message.includes(marker));
}

export function createRowDigestProbe(
  reader: FingerprintQueryable,
  log: (message: string) => void
): () => Promise<boolean> {
  let cached: Promise<boolean> | null = null;
  return () => {
    cached ??= reader
      .$queryRawUnsafe(
        "SELECT hex(sha3(group_concat(h, '' ORDER BY h))) AS v FROM (SELECT hex(sha3('probe')) AS h)"
      )
      .then(() => true)
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        if (isUnsupportedFeatureError(error)) {
          log(
            `sqlite row-digest fingerprint unavailable on this build, falling back to the portable child-row checksum: ${message}`
          );
          return false;
        }
        cached = null;
        log(
          `sqlite row-digest probe failed transiently, using the portable child-row checksum for this attempt only: ${message}`
        );
        return false;
      });
    return cached;
  };
}

export async function computeSyncedChildRowFingerprint(
  tx: FingerprintQueryable,
  sessionId: string,
  hasRowDigest: boolean
): Promise<string> {
  const parts: string[] = [];
  for (const projection of SYNCED_CHILD_ROW_PROJECTIONS) {
    parts.push(
      await computeProjectionFingerprint(
        tx,
        projection,
        sessionId,
        hasRowDigest
      )
    );
  }
  return parts.join("#");
}

async function computeProjectionFingerprint(
  tx: FingerprintQueryable,
  projection: SyncedChildRowProjection,
  sessionId: string,
  hasRowDigest: boolean
): Promise<string> {
  const sql = hasRowDigest
    ? rowDigestSql(projection)
    : portableRowChecksumSql(projection);
  const [row] = await tx.$queryRawUnsafe<{ fp: string }[]>(sql, sessionId);
  return row?.fp ?? "";
}

function rowDigestSql(projection: SyncedChildRowProjection): string {
  const encoded = `json_array(${projection.columns.join(", ")})`;
  return `SELECT COALESCE(hex(sha3(group_concat(h, '' ORDER BY h))), '') AS fp
            FROM (SELECT hex(sha3(${encoded})) AS h
                    FROM ${projection.table} WHERE session_id = $1)`;
}

function portableRowChecksumSql(projection: SyncedChildRowProjection): string {
  const encoded = `json_array(${projection.columns.join(", ")})`;
  return `WITH RECURSIVE
            encoded_rows(row_key, encoded) AS (
              SELECT rowid, ${encoded}
                FROM ${projection.table} WHERE session_id = $1
            ),
            character_folds(row_key, character_index, checksum_a, checksum_b) AS (
              SELECT row_key, 1, ${PORTABLE_CHECKSUM_SEED_A}, ${PORTABLE_CHECKSUM_SEED_B}
                FROM encoded_rows
              UNION ALL
              SELECT folds.row_key,
                     folds.character_index + 1,
                     (folds.checksum_a * ${PORTABLE_CHECKSUM_MULTIPLIER_A} + UNICODE(SUBSTR(rows.encoded, folds.character_index, 1))) % ${PORTABLE_CHECKSUM_MODULUS_A},
                     (folds.checksum_b * ${PORTABLE_CHECKSUM_MULTIPLIER_B} + UNICODE(SUBSTR(rows.encoded, folds.character_index, 1))) % ${PORTABLE_CHECKSUM_MODULUS_B}
                FROM character_folds AS folds
                JOIN encoded_rows AS rows ON rows.row_key = folds.row_key
               WHERE folds.character_index <= LENGTH(rows.encoded)
            ),
            row_checksums(checksum) AS (
              SELECT PRINTF('%08x%08x', folds.checksum_a, folds.checksum_b)
                FROM character_folds AS folds
                JOIN encoded_rows AS rows ON rows.row_key = folds.row_key
               WHERE folds.character_index > LENGTH(rows.encoded)
            )
          SELECT COALESCE(GROUP_CONCAT(checksum, ''), '') AS fp
            FROM (SELECT checksum FROM row_checksums ORDER BY checksum)`;
}

type SyncedChildRowProjection = {
  table: string;
  columns: readonly string[];
};

const SYNCED_EVENT_ROW_PROJECTION: SyncedChildRowProjection = {
  table: "events",
  columns: [
    "id",
    "agent_id",
    "event_type",
    "tool_name",
    "summary",
    "data",
    "created_at",
  ],
};

const SYNCED_CHILD_ROW_PROJECTIONS: readonly SyncedChildRowProjection[] = [
  {
    table: "agents",
    columns: [
      "id",
      "name",
      "type",
      "subagent_type",
      "status",
      "task",
      "parent_agent_id",
      "metadata",
      "started_at",
      "ended_at",
    ],
  },
  SYNCED_EVENT_ROW_PROJECTION,
  {
    table: "token_usage",
    columns: [
      "model",
      "input_tokens",
      "output_tokens",
      "cache_read_tokens",
      "cache_write_tokens",
      "cache_write_5m_tokens",
      "cache_write_1h_tokens",
      "cost_usd_estimated",
      "baseline_input",
      "baseline_output",
      "baseline_cache_read",
      "baseline_cache_write",
    ],
  },
  {
    table: "token_events",
    columns: [
      "model",
      "created_at",
      "input_tokens",
      "output_tokens",
      "cache_read_tokens",
      "cache_write_tokens",
      "cache_write_5m_tokens",
      "cache_write_1h_tokens",
      "cache_creation_cost_usd_estimated",
      "cost_usd_estimated",
    ],
  },
  {
    table: "session_artifact_links",
    columns: [
      "artifact_id",
      "relation",
      "method",
      "is_primary",
      "status",
      "observed_at",
      "CASE WHEN json_valid(evidence) THEN json_extract(evidence, '$.monitoredSessionActivity') ELSE NULL END",
    ],
  },
  {
    table: "pull_requests",
    columns: ["id", "repo_full_name", "pr_number", "branch_name"],
  },
  {
    table: "agent_component_session_usage",
    columns: [
      "component_kind",
      "component_key",
      "git_branch",
      "invocations",
      "error_count",
      "component_version_hash",
      "agent_component_id",
      "first_invoked_at",
      "last_invoked_at",
    ],
  },
  {
    table: "session_activity_segments",
    columns: [
      "phase",
      "start_ms",
      "end_ms",
      "confidence",
      "evidence_layers",
      "version",
      "work_item_ref",
      "subagent_id",
    ],
  },
  {
    table: "session_activity_metrics",
    columns: [
      "autonomy_band",
      "coverage",
      "spend_low_conf_usd",
      "spend_medium_conf_usd",
      "spend_high_conf_usd",
      "segment_count",
      "covered_segment_count",
      "version",
      "metric_version",
    ],
  },
];

export function computeSyncedEventRowFingerprint(
  tx: FingerprintQueryable,
  sessionId: string,
  hasRowDigest: boolean
): Promise<string> {
  return computeProjectionFingerprint(
    tx,
    SYNCED_EVENT_ROW_PROJECTION,
    sessionId,
    hasRowDigest
  );
}

const PORTABLE_CHECKSUM_SEED_A = 2_166_136_261;
const PORTABLE_CHECKSUM_SEED_B = 5381;
const PORTABLE_CHECKSUM_MULTIPLIER_A = 257;
const PORTABLE_CHECKSUM_MULTIPLIER_B = 263;
const PORTABLE_CHECKSUM_MODULUS_A = 2_147_483_647;
const PORTABLE_CHECKSUM_MODULUS_B = 2_147_483_629;
