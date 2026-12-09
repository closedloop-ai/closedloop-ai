import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AGENT_TURN_TIMESTAMPS_METADATA_KEY } from "@repo/lib/agent-sessions/agent-turn-timestamps";
import {
  compactMetadataForPreview,
  MAX_METADATA_KEYS,
  MetadataContentPolicy,
  OMITTED_METADATA_KEYS,
} from "@repo/lib/agent-sessions/metadata-preview";
import { test } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import {
  estimateSessionPayloadBytes,
  sanitizeSessionForSync,
} from "../src/main/agent-sync/agent-session-sync-payload.js";
import { sessionMetadataSelectExpression } from "../src/main/database/session-metadata-projection.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { loadSyncedSessionHydrationCosts } from "../src/main/database/synced-session-hydration-plan.js";
import { mapListItem } from "../src/main/session/shared-agent-sessions-api.js";

function emptyAttributionCache() {
  return {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  };
}

const NARROWED = {
  omitEventData: true,
  includeComponentUsage: true,
  omitPreviewStrippedMetadata: true,
};
const FULL = { omitEventData: true, includeComponentUsage: true };

function metadataBlob(messageCount: number): string {
  return JSON.stringify({
    slug: "iss-6119",
    gitBranch: "fix/iss-6119",
    messages: Array.from({ length: messageCount }, (_, index) => ({
      role: index % 2 === 0 ? "human" : "assistant",
      timestamp: `2026-07-10T0${index % 6}:0${index % 6}:00.000Z`,
      model: "model-a",
      text: `turn ${index} ${"y".repeat(64)}`,
    })),
    usageExtras: {
      web_search_requests: 3,
      ratio: 1.5,
      big: 12_345_678_901_234,
    },
    tokenSeries: Array.from({ length: 400 }, (_, index) => ({
      timestamp: `2026-07-10T00:00:${String(index % 60).padStart(2, "0")}.000Z`,
      model: "model-a",
      inputTokens: index,
      outputTokens: index * 2,
      padding: "z".repeat(256),
    })),
  });
}

function metadataAtKeyCap(): string {
  const entries: [string, unknown][] = Array.from(
    { length: MAX_METADATA_KEYS + 1 },
    (_, index) => [`key${index}`, index]
  );
  entries[40] = ["tokenSeries", [{ inputTokens: 1 }]];
  return JSON.stringify(Object.fromEntries(entries));
}

function turnTextHeavyBlob(): string {
  return JSON.stringify({
    slug: "iss-7775",
    gitBranch: "fix/iss-7775",
    messages: Array.from({ length: 40 }, (_, index) => ({
      role: index % 2 === 0 ? "human" : "assistant",
      timestamp: `2026-07-10T0${index % 6}:0${index % 6}:00.000Z`,
      model: "model-a",
      text: `turn ${index} ${"y".repeat(1200)}`,
    })),
  });
}

function turnTextHeavySession(): SyncedAgentSession {
  return {
    externalSessionId: "turn-text-heavy",
    status: "inactive",
    startedAt: "2026-07-10T00:00:00.000Z",
    updatedAt: "2026-07-10T06:00:00.000Z",
    metadata: JSON.parse(turnTextHeavyBlob()) as SyncedAgentSession["metadata"],
    agents: [],
    events: [],
    tokenUsageByModel: [],
  };
}

async function seedSession(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  id: string,
  metadata: string | null,
  relationCount: number
) {
  await db.run(
    `INSERT INTO sessions (id, status, started_at, updated_at, ended_at, metadata)
     VALUES (?, ?, ?, ?, ?, ?)`,
    id,
    "inactive",
    "2026-07-10T00:00:00.000Z",
    "2026-07-10T06:00:00.000Z",
    "2026-07-10T05:00:00.000Z",
    metadata
  );
  for (let index = 0; index < relationCount; index++) {
    await db.run(
      `INSERT INTO events (id, session_id, event_type, created_at, data)
       VALUES (?, ?, ?, ?, ?)`,
      `${id}-evt-${index}`,
      id,
      "PostToolUse",
      `2026-07-10T0${index % 6}:10:00.000Z`,
      JSON.stringify({ payload: "p".repeat(128) })
    );
    await db.run(
      `INSERT INTO token_events
         (session_id, model, created_at, input_tokens, output_tokens, cost_usd_estimated, cost_summary)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      `model-${index}`,
      `2026-07-10T0${index % 6}:20:00.000Z`,
      100 + index,
      200 + index,
      0.25,
      JSON.stringify({
        completeness: "partial",
        reason: "legacy_record",
        subtotalUsd: 0.25,
        lanes: [{ basis: "api_estimated", subtotalUsd: 0.25 }],
      })
    );
  }
}

async function withSeededDb<T>(
  run: (db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>) => Promise<T>
): Promise<T> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss6119-metadata-"));
  try {
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T06:00:00.000Z",
    });
    try {
      await seedSession(db, "many", metadataBlob(40), 6);
      await seedSession(db, "one", metadataBlob(1), 1);
      await seedSession(db, "none", metadataBlob(0), 0);
      await seedSession(db, "null-metadata", null, 1);
      await seedSession(db, "turn-text-heavy", turnTextHeavyBlob(), 0);
      await seedSession(db, "malformed-metadata", "{not json", 1);
      await seedSession(
        db,
        "no-dropped-key",
        JSON.stringify({ slug: "plain", messages: [] }),
        1
      );
      await seedSession(db, "key-cap", metadataAtKeyCap(), 0);
      await seedSession(db, "legacy-agent", metadataBlob(40), 0);
      return await run(db);
    } finally {
      await db.close?.();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const JSON_VALID_GUARD = /json_valid\(metadata\)/;
const JSON_REPLACE_CALL = /json_replace\(metadata, '\$\.tokenSeries', 0\)/;
const JSON_REPLACE_ANY = /json_replace\(/;
const SIZING_BARE_METADATA_SQL = /LENGTH\(CAST\(s\.metadata AS BLOB\)\)/;

const ALL_IDS = [
  "many",
  "one",
  "none",
  "null-metadata",
  "malformed-metadata",
  "no-dropped-key",
];

test("ISS-6119: the narrowed hydration strips exactly the omitted key values", async () => {
  await withSeededDb(async (db) => {
    const [full] = await db.syncSource.loadSyncedSessions(
      ["many"],
      emptyAttributionCache(),
      FULL
    );
    const [narrow] = await db.syncSource.loadSyncedSessions(
      ["many"],
      emptyAttributionCache(),
      NARROWED
    );
    assert.ok(full && narrow, "both reads hydrated the session");

    const fullMetadata = full.metadata as Record<string, unknown>;
    const narrowMetadata = narrow.metadata as Record<string, unknown>;
    for (const key of OMITTED_METADATA_KEYS) {
      assert.ok(
        key in fullMetadata,
        `the un-narrowed read still materializes ${key}`
      );
      assert.equal(
        narrowMetadata[key],
        0,
        `the narrowed read never materializes ${key}'s payload`
      );
    }

    const expected = { ...fullMetadata };
    for (const key of OMITTED_METADATA_KEYS) {
      expected[key] = 0;
    }
    assert.deepEqual(
      narrowMetadata,
      expected,
      "outside the dropped keys the narrowed metadata is identical"
    );
  });
});

test("ISS-6119: stripping a key does not pull the 81st key into the preview", async () => {
  await withSeededDb(async (db) => {
    const [full] = await db.syncSource.loadSyncedSessions(
      ["key-cap"],
      emptyAttributionCache(),
      FULL
    );
    const [narrow] = await db.syncSource.loadSyncedSessions(
      ["key-cap"],
      emptyAttributionCache(),
      NARROWED
    );
    assert.ok(full && narrow, "both key-cap reads hydrated the session");
    const fullPreview = compactMetadataForPreview(full.metadata);
    const narrowPreview = compactMetadataForPreview(narrow.metadata);
    assert.deepEqual(narrowPreview, fullPreview);
    assert.ok(fullPreview && !("key80" in fullPreview));
  });
});

test("ISS-6119: the cloud-sync payload is byte-identical across both arms", async () => {
  await withSeededDb(async (db) => {
    const full = await db.syncSource.loadSyncedSessions(
      ALL_IDS,
      emptyAttributionCache(),
      FULL
    );
    const narrow = await db.syncSource.loadSyncedSessions(
      ALL_IDS,
      emptyAttributionCache(),
      NARROWED
    );
    assert.equal(
      narrow.length,
      full.length,
      "the narrowed read returns every session the full read did"
    );
    assert.equal(full.length, ALL_IDS.length, "every seeded session hydrated");

    for (const [index, fullSession] of full.entries()) {
      const narrowSession = narrow[index];
      assert.equal(
        narrowSession.externalSessionId,
        fullSession.externalSessionId,
        "order is preserved"
      );
      assert.deepEqual(
        JSON.parse(
          JSON.stringify(
            sanitizeSessionForSync(narrowSession, MetadataContentPolicy.Retain)
          )
        ),
        JSON.parse(
          JSON.stringify(
            sanitizeSessionForSync(fullSession, MetadataContentPolicy.Retain)
          )
        ),
        `the synced payload for ${fullSession.externalSessionId} is unchanged`
      );
    }
  });
});

test("ISS-9864: the agent-turn key resolves identically on the drain's projection and the regen script's", async () => {
  await withSeededDb(async (db) => {
    const ids = ["many", "one", "no-dropped-key", "none", "legacy-agent"];
    const [full, narrow] = await Promise.all([
      db.syncSource.loadSyncedSessions(ids, emptyAttributionCache(), FULL),
      db.syncSource.loadSyncedSessions(ids, emptyAttributionCache(), NARROWED),
    ]);
    const keyOn = (session: SyncedAgentSession) =>
      (
        sanitizeSessionForSync(session, MetadataContentPolicy.Retain)
          .metadata as Record<string, unknown>
      )[AGENT_TURN_TIMESTAMPS_METADATA_KEY];
    for (const [index, id] of ids.entries()) {
      const onFull = keyOn(full[index]);
      const onNarrow = keyOn(narrow[index]);
      assert.deepEqual(onNarrow, onFull, `${id}: both projections agree`);
      if (id === "none" || id === "legacy-agent") {
        assert.ok(
          Array.isArray(onFull),
          `${id} has no token events: key present`
        );
      } else {
        assert.equal(onFull, undefined, `${id} synced token events: no key`);
      }
    }
    assert.deepEqual(keyOn(full[3]), [], "`none` seeds zero messages");
    assert.equal((keyOn(full[4]) as string[]).length, 20);
  });
});

test("ISS-6119: every field the list fold reads is identical across both arms", async () => {
  await withSeededDb(async (db) => {
    const full = await db.syncSource.loadSyncedSessions(
      ALL_IDS,
      emptyAttributionCache(),
      FULL
    );
    const narrow = await db.syncSource.loadSyncedSessions(
      ALL_IDS,
      emptyAttributionCache(),
      NARROWED
    );
    for (const [index, fullSession] of full.entries()) {
      assert.deepEqual(
        withoutMetadata(narrow[index]),
        withoutMetadata(fullSession),
        `${fullSession.externalSessionId}: the list-visible projection is unchanged`
      );
    }
  });
});

test("ISS-6119: the rendered list row is identical across both arms", async () => {
  await withSeededDb(async (db) => {
    const full = await db.syncSource.loadSyncedSessions(
      ALL_IDS,
      emptyAttributionCache(),
      FULL
    );
    const narrow = await db.syncSource.loadSyncedSessions(
      ALL_IDS,
      emptyAttributionCache(),
      NARROWED
    );
    for (const [index, fullSession] of full.entries()) {
      assert.deepEqual(
        mapListItem(narrow[index]),
        mapListItem(fullSession),
        `${fullSession.externalSessionId}: the rendered list row is unchanged`
      );
    }
  });
});

test("ISS-6119: a NULL or malformed metadata blob passes through instead of aborting the read", async () => {
  await withSeededDb(async (db) => {
    const narrow = await db.syncSource.loadSyncedSessions(
      ["null-metadata", "malformed-metadata", "many"],
      emptyAttributionCache(),
      NARROWED
    );
    assert.equal(narrow.length, 3, "the corrupt rows did not abort the chunk");
    const byId = new Map(narrow.map((s) => [s.externalSessionId, s]));
    assert.equal(
      byId.get("null-metadata")?.metadata ?? null,
      null,
      "a NULL blob stays null"
    );
    assert.equal(
      byId.get("malformed-metadata")?.metadata ?? null,
      null,
      "a malformed blob still parses to null, exactly as the un-narrowed read leaves it"
    );
    assert.ok(
      byId.get("many")?.metadata,
      "the healthy session in the same chunk still hydrated"
    );
  });
});

test("ISS-6119: the oversized-session probe sizes the same payload it always did", async () => {
  await withSeededDb(async (db) => {
    const probe = db.syncSource.findLocallyOversizedSessions;
    assert.ok(probe, "the sync source exposes the oversized probe");
    const oversized = await probe(ALL_IDS, 1);
    assert.equal(
      oversized.length,
      ALL_IDS.length,
      "a 1-byte cap reports every seeded session, so every estimate is observable"
    );
    for (const entry of oversized) {
      assert.ok(
        entry.payloadBytes > 1,
        `${entry.id}: the probe reports a real byte estimate`
      );
    }
    const many = oversized.find((entry) => entry.id === "many");
    const none = oversized.find((entry) => entry.id === "none");
    assert.ok(many && none, "both cohorts were probed");
    assert.ok(
      many.payloadBytes < none.payloadBytes * 20,
      "the estimate tracks the COMPACTED payload, not the raw metadata blob"
    );
  });
});

test("ISS-6119: the detail/branch-trace shape keeps the full blob", async () => {
  await withSeededDb(async (db) => {
    const [detail] = await db.syncSource.loadSyncedSessions(
      ["many"],
      emptyAttributionCache()
    );
    assert.ok(detail?.metadata, "the detail shape hydrated metadata");
    for (const key of OMITTED_METADATA_KEYS) {
      assert.ok(
        key in (detail.metadata as Record<string, unknown>),
        `the default shape still carries ${key}`
      );
    }
  });
});

test("ISS-6119: the SIZING read never pays for the narrowing it does not benefit from", async () => {
  const statements: string[] = [];
  const reader = {
    read: (
      fn: (client: {
        $queryRawUnsafe: (sql: string) => Promise<unknown[]>;
      }) => unknown
    ) =>
      fn({
        $queryRawUnsafe: (sql: string) => {
          statements.push(sql);
          return Promise.resolve([]);
        },
      }),
  } as unknown as Parameters<typeof loadSyncedSessionHydrationCosts>[0];

  await loadSyncedSessionHydrationCosts(reader, ["s"], {
    omitEventData: true,
    omitTokenEventCostColumns: true,
  });
  assert.equal(statements.length, 1, "the sizing read is one statement");
  assert.ok(
    !JSON_REPLACE_ANY.test(statements[0]),
    "the sizing read does not re-parse metadata it only measures"
  );
  assert.ok(
    SIZING_BARE_METADATA_SQL.test(statements[0]),
    "it sizes the bare stored column, accepting the documented over-estimate"
  );
});

test("ISS-6119: the SQL projection is opt-in and degrades to the bare column", () => {
  assert.equal(
    sessionMetadataSelectExpression(false),
    "metadata",
    "off is the bare column — the read is byte-for-byte what it was"
  );
  const on = sessionMetadataSelectExpression(true);
  assert.match(on, JSON_VALID_GUARD, "the malformed-JSON guard is present");
  assert.match(on, JSON_REPLACE_CALL);
  assert.equal(
    sessionMetadataSelectExpression(true, "s.metadata", ["ok", "not ok"]),
    "s.metadata",
    "a key that is not a plain identifier degrades to no strip, never a malformed path"
  );
  assert.equal(
    sessionMetadataSelectExpression(true, "s.metadata", []),
    "s.metadata",
    "an empty key set is a no-op projection"
  );
});

function withoutMetadata(session: Record<string, unknown>): unknown {
  const { metadata, ...rest } = session;
  return rest;
}

test("ISS-7775: the oversized probe is a LOWER bound at every tier, not the widest one", async () => {
  await withSeededDb(async (db) => {
    const probe = db.syncSource.findLocallyOversizedSessions;
    assert.ok(probe, "the sync source exposes the oversized probe");

    const narrowBytes = estimateSessionPayloadBytes(
      sanitizeSessionForSync(turnTextHeavySession(), MetadataContentPolicy.Omit)
    );
    const wideBytes = estimateSessionPayloadBytes(
      sanitizeSessionForSync(
        turnTextHeavySession(),
        MetadataContentPolicy.Retain
      )
    );
    assert.ok(
      wideBytes > narrowBytes,
      "the two policies size this session identically, so the cap below cannot tell them apart and the assertion proves nothing"
    );
    const capBetween = Math.floor((narrowBytes + wideBytes) / 2);

    const oversized = await probe(["turn-text-heavy"], capBetween);
    assert.deepEqual(
      oversized,
      [],
      "a turn-text-heavy session was reported locally oversized at a cap its real below-full payload fits — the probe is sizing at the widest policy, so it dead-letters sessions that sync fine"
    );

    const alwaysOversized = await probe(["turn-text-heavy"], 1);
    assert.equal(
      alwaysOversized.length,
      1,
      "a 1-byte cap reported nothing, so the probe cannot observe an oversize and the empty result above is meaningless"
    );
  });
});
