import {
  applyDesktopBusyTimeout,
  applyDesktopSeedPragmas,
  openSeedClient,
  SEED_SCHEMA_TIMEOUT_MS,
  waitForColumnsPresent,
} from "./desktop-seed-core";

export type ActivitySegmentSeed = {
  phase: string;
  startMs: number;
  endMs: number;
  confidence?: number;
  evidenceLayers?: string[];
};

const ACTIVITY_SEGMENTS_TABLE = "session_activity_segments";

const ACTIVITY_SEGMENT_REQUIRED_COLUMNS = [
  "phase",
  "start_ms",
  "end_ms",
  "confidence",
  "evidence_layers",
  "version",
  "work_item_ref",
  "subagent_id",
  "observed_at",
] as const;

export async function seedSessionActivitySegments(
  userDataDir: string,
  sessionId: string,
  segments: readonly ActivitySegmentSeed[],
  options: { classifierVersion?: number; schemaTimeoutMs?: number } = {}
): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopSeedPragmas(client);
    await waitForColumnsPresent(
      client,
      ACTIVITY_SEGMENTS_TABLE,
      ACTIVITY_SEGMENT_REQUIRED_COLUMNS,
      options.schemaTimeoutMs ?? SEED_SCHEMA_TIMEOUT_MS
    );
    const observedAt = new Date().toISOString();
    const version = options.classifierVersion ?? 1;
    await client.batch(
      segments.map((segment, index) => ({
        sql: `INSERT INTO session_activity_segments
                (id, session_id, phase, start_ms, end_ms, confidence,
                 evidence_layers, version, work_item_ref, subagent_id, observed_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
        args: [
          `${sessionId}-segment-${index}`,
          sessionId,
          segment.phase,
          segment.startMs,
          segment.endMs,
          segment.confidence ?? 1,
          JSON.stringify(segment.evidenceLayers ?? []),
          version,
          observedAt,
        ],
      })),
      "write"
    );
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

export async function waitForActivitySegmentsSchema(
  userDataDir: string,
  timeoutMs = SEED_SCHEMA_TIMEOUT_MS
): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopBusyTimeout(client);
    await waitForColumnsPresent(
      client,
      ACTIVITY_SEGMENTS_TABLE,
      ACTIVITY_SEGMENT_REQUIRED_COLUMNS,
      timeoutMs
    );
  } finally {
    client.close();
  }
}

export async function waitForActivityTokenEventsSchema(
  userDataDir: string,
  timeoutMs = SEED_SCHEMA_TIMEOUT_MS
): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopBusyTimeout(client);
    await waitForColumnsPresent(
      client,
      TOKEN_EVENTS_TABLE,
      TOKEN_EVENT_REQUIRED_COLUMNS,
      timeoutMs
    );
  } finally {
    client.close();
  }
}

const TOKEN_EVENTS_TABLE = "token_events";

const TOKEN_EVENT_REQUIRED_COLUMNS = [
  "session_id",
  "transport_id",
  "model",
  "created_at",
  "input_tokens",
  "output_tokens",
  "cache_read_tokens",
  "cache_write_tokens",
  "cost_usd_estimated",
] as const;

const SEED_TOKEN_EVENT_MODEL = "seed-model";

export type ActivityTokenEventSeed = {
  createdAt: string;
  costUsd: number;
  inputTokens?: number;
  outputTokens?: number;
};

export async function seedSessionTokenEvents(
  userDataDir: string,
  sessionId: string,
  events: readonly ActivityTokenEventSeed[],
  options: { schemaTimeoutMs?: number } = {}
): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopSeedPragmas(client);
    await waitForColumnsPresent(
      client,
      TOKEN_EVENTS_TABLE,
      TOKEN_EVENT_REQUIRED_COLUMNS,
      options.schemaTimeoutMs ?? SEED_SCHEMA_TIMEOUT_MS
    );
    await client.batch(
      events.map((event, index) => ({
        sql: `INSERT INTO token_events
                (session_id, transport_id, model, created_at,
                 input_tokens, output_tokens, cache_read_tokens,
                 cache_write_tokens, cost_usd_estimated)
              VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?)`,
        args: [
          sessionId,
          `${sessionId}-token-event-${index}`,
          SEED_TOKEN_EVENT_MODEL,
          event.createdAt,
          event.inputTokens ?? 0,
          event.outputTokens ?? 0,
          event.costUsd,
        ],
      })),
      "write"
    );
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}
