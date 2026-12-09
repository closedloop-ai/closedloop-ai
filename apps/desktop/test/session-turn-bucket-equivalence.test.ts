import assert from "node:assert/strict";
import { test } from "vitest";
import { backfillSessionTurnBuckets } from "../src/main/database/session-analytics-maintenance.js";
import { rebuildSessionTurnBuckets } from "../src/main/database/turn-buckets.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const turnsOracle = (ph: string) =>
  `SELECT 'human' AS kind, json_extract(m.value,'$.timestamp') AS ts
   FROM sessions s
   JOIN json_each(CASE WHEN json_valid(s.metadata)
                       THEN CASE WHEN json_type(s.metadata,'$.messages')='array'
                                 THEN s.metadata END END, '$.messages') m
   WHERE s.id IN (${ph})
     AND m.type='object'
     AND json_extract(m.value,'$.role')='human'
     AND json_type(m.value,'$.timestamp') IN ('text','integer','real')
     -- COALESCE every extraction: an absent entrypoint/permissionMode yields
     -- SQL NULL, and NULL propagates through OR so the whole predicate becomes
     -- NULL and NOT NULL filters the row out entirely — silently dropping human
     -- rows for any session that simply has no permissionMode.
     AND NOT (CASE WHEN json_valid(s.metadata) THEN
                COALESCE(lower(json_extract(s.metadata,'$.entrypoint')),'') LIKE 'sdk-%'
                OR COALESCE(lower(json_extract(s.metadata,'$.entrypoint')),'') LIKE '%exec%'
                OR COALESCE(json_extract(s.metadata,'$.permissionMode'),'') = 'bypassPermissions'
              ELSE 0 END)
   UNION ALL
   SELECT 'agent' AS kind, json_extract(t.value,'$.timestamp') AS ts
   FROM sessions s
   JOIN json_each(CASE WHEN json_valid(s.metadata)
                       THEN CASE WHEN json_type(s.metadata,'$.tokenSeries')='array'
                                 THEN s.metadata END END, '$.tokenSeries') t
   WHERE s.id IN (${ph})
     -- ISS-8259 review (davetho): the agent half picks ONE basis, on the SAME
     -- condition the cloud splits on — token-event presence. This arm is the
     -- round-trip side of that if/else, so it is gated too; leaving it
     -- unconditional is what let a series-bearing session with no token events
     -- read its series here while the cloud read its messages.
     AND EXISTS (
       SELECT 1 FROM token_events te WHERE te.session_id = s.id
     )
     AND t.type='object'
     AND json_extract(t.value,'$.timestamp') GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'
     AND strftime('%Y-%m-%d', json_extract(t.value,'$.timestamp')) IS NOT NULL
   UNION ALL
   SELECT 'agent' AS kind, json_extract(m.value,'$.timestamp') AS ts
   FROM sessions s
   JOIN json_each(CASE WHEN json_valid(s.metadata)
                       THEN CASE WHEN json_type(s.metadata,'$.messages')='array'
                                 THEN s.metadata END END, '$.messages') m
   WHERE s.id IN (${ph})
     -- ISS-8259 disjointness, and it is now ONE condition, not two.
     -- token_events is the twin of the cloud's NOT EXISTS against
     -- agent_session_token_events — the table that actually syncs — and it is
     -- the exact complement of the EXISTS on the round-trip arm above, so the
     -- two arms partition every session and double-counting is structural
     -- rather than conditional. The empty-tokenSeries clause that used to sit
     -- here was removed with its counterpart in the derivation: it made this
     -- arm skip a session the cloud counts from its messages.
     AND NOT EXISTS (
       SELECT 1 FROM token_events te WHERE te.session_id = s.id
     )
     AND m.type='object'
     AND (
       json_extract(m.value,'$.role')='assistant'
       OR (json_extract(m.value,'$.role')='human'
           AND (CASE WHEN json_valid(s.metadata) THEN
                  COALESCE(lower(json_extract(s.metadata,'$.entrypoint')),'') LIKE 'sdk-%'
                  OR COALESCE(lower(json_extract(s.metadata,'$.entrypoint')),'') LIKE '%exec%'
                  OR COALESCE(json_extract(s.metadata,'$.permissionMode'),'') = 'bypassPermissions'
                ELSE 0 END))
     )
     -- 'text' ONLY, never integer/real: this arm mirrors the cloud's
     -- jsonb_typeof(m -> 'timestamp') = 'string'. Only the human arm above takes
     -- a number, and only because FEA-3597 froze its output byte-identical.
     AND json_type(m.value,'$.timestamp') = 'text'
     -- ISS-8259: an OFFSET-bearing instant is rejected on this arm only. Both
     -- surfaces accept it and then disagree — PostgreSQL's cast to a zone-less
     -- timestamp DISCARDS the offset while toCanonicalIso converts it — so
     -- counting it would put one turn on two different days. Neither GLOB below
     -- admits the spelling; this comment is why neither may be loosened into one
     -- that would.
     --
     -- ISS-8398 AMENDED the standing requirement that used to sit here, so it is
     -- restated rather than deleted. It read: any seed reaching this arm must
     -- spell its timestamp canonically, because the store holds
     -- toCanonicalIso(ts) while this oracle compares the RAW value. That is
     -- still true of every spelling but ONE. The zone-less form is now counted
     -- by the derivation and stored canonically (...T09:02:00 becomes
     -- ...T09:02:00.000Z), so the raw text and the stored text genuinely differ.
     -- The comparison still holds because this oracle never compares the text.
     -- It compares the day and hour SQLite derives from it, and SQLite
     -- reads a zone-less date-time and a Z-suffixed one as the same UTC instant
     -- (verified directly: strftime over the two spellings agrees under both UTC
     -- and 'localtime'). No OTHER non-canonical spelling has been admitted, so a
     -- no-millis ...T10:00:00Z seed would still be dropped here and surface as a
     -- phantom disagreement. derive.test.ts owns normalization.
     --
     -- The GLOBs are separate FULL patterns ORed together, never one loosened
     -- pattern. A pattern relaxed enough to admit the zone-less forms (say, by
     -- dropping the trailing .[0-9][0-9][0-9]Z run, or by ending in *) would
     -- also admit the 2026-07-06T09:03:00+02:00 seed below, silently reversing
     -- the offset ruling this ticket reserves for a human. Every pattern here
     -- is exact-length, so no offset form can satisfy one: verified that each
     -- of the four rejects both 2026-07-06T09:03:00+02:00 and its fractional
     -- spelling.
     --
     -- There are FOUR because ISS-8398 admits THREE zone-less spellings, not
     -- one. readZoneLessAsUtc names the zone of anything matching
     -- YYYY-MM-DDT[digits : .]+, so exact-second, minute-only and fractional
     -- forms all reach the arm, and each gets its own seed below. A twin that
     -- covered only the exact-second form would leave two thirds of the
     -- widening cross-checked by nothing but the unit suite.
     --
     -- A fractional form with MORE than one digit is admitted by production but
     -- NOT by these patterns, because GLOB cannot express "one or more digits"
     -- without a trailing * that would readmit the offset forms. That narrowing
     -- is deliberate and seed-visible: no such seed exists, so the arms cannot
     -- disagree over one. session-turn-bucket-zone-less-instant.test.ts owns
     -- that spelling.
     AND (
       json_extract(m.value,'$.timestamp') GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'
       OR json_extract(m.value,'$.timestamp') GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]'
       OR json_extract(m.value,'$.timestamp') GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]'
       OR json_extract(m.value,'$.timestamp') GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9]'
     )
     AND strftime('%Y-%m-%d', json_extract(m.value,'$.timestamp')) IS NOT NULL
     -- ISS-8398: does the DAY exist? Normalizing ONLY the date part and
     -- comparing it to the text it came from is the independent SQL expression
     -- of namesARealCalendarDay: SQLite rolls 2026-02-30 to 2026-03-02 exactly
     -- as Date.parse does, so the two arms drop the same rows. Deliberately
     -- narrow — the FULL string normalized and compared would also reject
     -- 2026-06-03T24:00:00Z, a legal end-of-day both Postgres and the JS arm
     -- count.
     AND strftime('%Y-%m-%d', substr(json_extract(m.value,'$.timestamp'),1,10))
         = substr(json_extract(m.value,'$.timestamp'),1,10)
     -- ISS-8398: and does the YEAR exist? PostgreSQL's proleptic calendar runs
     -- 1 BC -> 1 AD with no year 0, so it refuses a 0000-… row that both JS
     -- Date and SQLite happily represent — the day check above cannot see this
     -- because 0000-01-01 IS a well-formed day in both. A plain text compare
     -- rather than another strftime, so the oracle stays independent of
     -- whatever SQLite chooses to do with year zero. Only 0 is excluded: years
     -- 1-99 are valid Postgres timestamps and are counted by both surfaces.
     AND substr(json_extract(m.value,'$.timestamp'),1,4) <> '0000'`;

type Seed = {
  id: string;
  entrypoint: string;
  permissionMode?: string;
  messages?: unknown[];
  tokenSeries?: unknown[];
  metadataRaw?: string;
  tokenEvent?: string;
};

const tok = (timestamp: string, extra: Record<string, unknown> = {}) => ({
  timestamp,
  model: "m",
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  ...extra,
});

const SEEDS: Seed[] = [
  {
    id: "s-cli",
    entrypoint: "cli",
    messages: [
      { role: "human", timestamp: "2026-07-01T10:15:00Z" },
      { role: "assistant", timestamp: "2026-07-01T10:16:00Z" },
      { role: "assistant", timestamp: "2026-07-01T10:16:00Z" },
      { role: "tool", timestamp: "2026-07-01T10:17:00Z" },
      { role: "human" },
      "a-string-primitive",
    ],
    tokenSeries: [
      tok("2026-07-01T10:16:00.000Z"),
      tok("2026-07-01T10:16:00.000Z"),
      tok("2026-07-01T10:18:00.000Z", { subagentId: "agent-abc" }),
      "a-string-primitive",
      { model: "m" },
    ],
  },
  {
    id: "s-sdk",
    entrypoint: "sdk-ts",
    messages: [
      { role: "human", timestamp: "2026-07-02T09:00:00Z" },
      { role: "assistant", timestamp: "2026-07-02T09:05:00Z" },
    ],
    tokenSeries: [tok("2026-07-02T09:05:00.000Z")],
  },
  {
    id: "s-exec",
    entrypoint: "some-exec-runner",
    messages: [{ role: "human", timestamp: "2026-07-02T14:00:00Z" }],
    tokenSeries: [tok("2026-07-02T14:01:00.000Z")],
  },
  {
    id: "s-codex-exec",
    entrypoint: "codex_exec",
    messages: [{ role: "human", timestamp: "2026-07-03T09:00:00Z" }],
    tokenSeries: [tok("2026-07-03T09:01:00.000Z")],
  },
  {
    id: "s-codex-ide",
    entrypoint: "codex_sdk_ts",
    messages: [{ role: "human", timestamp: "2026-07-03T08:00:00Z" }],
  },
  {
    id: "s-bypass",
    entrypoint: "cli",
    permissionMode: "bypassPermissions",
    messages: [{ role: "human", timestamp: "2026-07-03T10:00:00.000Z" }],
  },
  {
    id: "s-human",
    entrypoint: "cli",
    permissionMode: "default",
    messages: [{ role: "human", timestamp: "2026-07-03T11:00:00Z" }],
  },
  {
    id: "s-no-series",
    entrypoint: "cli",
    messages: [
      { role: "human", timestamp: "2026-07-04T10:00:00.000Z" },
      { role: "assistant", timestamp: "2026-07-04T10:01:00.000Z" },
    ],
    tokenSeries: [],
  },
  {
    id: "s-legacy-headless",
    entrypoint: "codex_exec",
    messages: [
      { role: "assistant", timestamp: "2026-07-05T09:00:00.000Z" },
      { role: "human", timestamp: "2026-07-05T09:00:01.000Z" },
    ],
    tokenSeries: [],
  },
  {
    id: "s-legacy-excluded",
    entrypoint: "cli",
    messages: [
      { role: "tool", timestamp: "2026-07-06T09:00:00.000Z" },
      { role: "assistant", timestamp: 1_781_000_000_000 },
      { role: "assistant", timestamp: "2026-07-06T09:03:00+02:00" },
      { role: "assistant" },
      "a-string-primitive",
    ],
    tokenSeries: [],
  },
  {
    id: "s-legacy-zoneless",
    entrypoint: "cli",
    messages: [{ role: "assistant", timestamp: "2026-07-06T09:02:00" }],
    tokenSeries: [],
  },
  {
    id: "s-legacy-zoneless-minute",
    entrypoint: "cli",
    messages: [{ role: "assistant", timestamp: "2026-07-06T09:04" }],
    tokenSeries: [],
  },
  {
    id: "s-legacy-zoneless-frac",
    entrypoint: "cli",
    messages: [{ role: "assistant", timestamp: "2026-07-06T09:05:00.5" }],
    tokenSeries: [],
  },
  {
    id: "s-legacy-impossible-day",
    entrypoint: "cli",
    messages: [{ role: "assistant", timestamp: "2026-02-30T00:30:00.000Z" }],
    tokenSeries: [],
  },
  {
    id: "s-legacy-year-zero",
    entrypoint: "cli",
    messages: [{ role: "assistant", timestamp: "0000-01-01T00:30:00.000Z" }],
    tokenSeries: [],
  },
  {
    id: "s-synth-events",
    entrypoint: "cli",
    messages: [{ role: "assistant", timestamp: "2026-07-07T09:00:00.000Z" }],
    tokenSeries: [],
    tokenEvent: "2026-07-07T09:00:00.000Z",
  },
  {
    id: "s-no-messages",
    entrypoint: "cli",
    tokenSeries: [tok("2026-07-04T11:00:00.000Z")],
  },
  { id: "s-malformed", entrypoint: "cli", metadataRaw: "{not valid json" },
  { id: "s-nomsgs", entrypoint: "cli" },
];

function norm(rows: Record<string, unknown>[], keys: string[]) {
  return rows.map((r) => {
    const o: Record<string, unknown> = {};
    for (const k of keys) {
      o[k] = k === "day" ? r[k] : Number(r[k]);
    }
    return o;
  });
}

test("session_turn_bucket read == independent SQL oracle (heatmap + autonomy)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await prisma.write(async (client) => {
      for (const s of SEEDS) {
        const metadata =
          s.metadataRaw ??
          JSON.stringify({
            entrypoint: s.entrypoint,
            ...(s.permissionMode === undefined
              ? {}
              : { permissionMode: s.permissionMode }),
            ...(s.messages === undefined ? {} : { messages: s.messages }),
            ...(s.tokenSeries === undefined
              ? {}
              : { tokenSeries: s.tokenSeries }),
          });
        await client.$executeRawUnsafe(
          "INSERT INTO sessions (id, status, started_at, ended_at, metadata) VALUES ($1,$2,$3,$4,$5)",
          s.id,
          "completed",
          "2026-07-01T00:00:00Z",
          "2026-07-01T01:00:00Z",
          metadata
        );
        const tokenEventInstants =
          s.tokenEvent === undefined
            ? (s.tokenSeries ?? []).flatMap((entry) =>
                typeof entry === "object" &&
                entry !== null &&
                typeof (entry as { timestamp?: unknown }).timestamp === "string"
                  ? [(entry as { timestamp: string }).timestamp]
                  : []
              )
            : [s.tokenEvent];
        for (const instant of tokenEventInstants) {
          await client.$executeRawUnsafe(
            `INSERT INTO token_events
               (session_id, model, created_at, input_tokens, output_tokens,
                cache_read_tokens, cache_write_tokens)
             VALUES ($1,$2,$3,1,1,0,0)`,
            s.id,
            "m",
            instant
          );
        }
      }
    });
    const ids = SEEDS.map((s) => s.id);
    await prisma.write((client) =>
      client.$transaction((tx) => rebuildSessionTurnBuckets(tx, ids))
    );

    const ph = ids.map(() => "?").join(",");
    const WSTART = "2020-01-01T00:00:00Z";
    const WEND = "2030-01-01T00:00:00Z";
    const oracleParams = [...ids, ...ids, ...ids];

    const oldHeatmap = await prisma.read((r) =>
      r.$queryRawUnsafe<Record<string, unknown>[]>(
        `SELECT strftime('%Y-%m-%d',t.ts,'localtime') AS day,
                CAST(strftime('%H',t.ts,'localtime') AS INTEGER) AS hour,
                COUNT(*) FILTER (WHERE t.kind='human') AS human,
                COUNT(*) FILTER (WHERE t.kind='agent') AS agent
         FROM (${turnsOracle(ph)}) t
         WHERE t.ts IS NOT NULL
         GROUP BY day,hour HAVING day IS NOT NULL ORDER BY day,hour`,
        ...oracleParams
      )
    );
    const newHeatmap = await prisma.read((r) =>
      r.$queryRawUnsafe<Record<string, unknown>[]>(
        `SELECT strftime('%Y-%m-%d',b.ts,'localtime') AS day,
                CAST(strftime('%H',b.ts,'localtime') AS INTEGER) AS hour,
                SUM(CASE WHEN b.turn_kind='human' THEN b.turn_count ELSE 0 END) AS human,
                SUM(CASE WHEN b.turn_kind='agent' THEN b.turn_count ELSE 0 END) AS agent
         FROM session_turn_bucket b JOIN sessions s ON s.id=b.session_id
         WHERE s.started_at IS NOT NULL AND s.started_at BETWEEN ? AND ?
         GROUP BY day,hour HAVING day IS NOT NULL ORDER BY day,hour`,
        WSTART,
        WEND
      )
    );
    const hkeys = ["day", "hour", "human", "agent"];
    assert.deepEqual(norm(newHeatmap, hkeys), norm(oldHeatmap, hkeys));
    assert.ok(oldHeatmap.length > 0, "expected some heatmap cells");

    const oldAuto = await prisma.read((r) =>
      r.$queryRawUnsafe<Record<string, unknown>[]>(
        `SELECT strftime('%Y-%m-%d',t.ts,'localtime') AS day,
                COUNT(*) FILTER (WHERE t.kind='agent') AS agent,
                COUNT(*) AS total
         FROM (${turnsOracle(ph)}) t
         WHERE t.ts IS NOT NULL
         GROUP BY day HAVING day IS NOT NULL ORDER BY day`,
        ...oracleParams
      )
    );
    const newAuto = await prisma.read((r) =>
      r.$queryRawUnsafe<Record<string, unknown>[]>(
        `SELECT strftime('%Y-%m-%d',b.ts,'localtime') AS day,
                SUM(CASE WHEN b.turn_kind='agent' THEN b.turn_count ELSE 0 END) AS agent,
                SUM(b.turn_count) AS total
         FROM session_turn_bucket b JOIN sessions s ON s.id=b.session_id
         WHERE s.started_at IS NOT NULL AND s.started_at BETWEEN ? AND ?
         GROUP BY day HAVING day IS NOT NULL ORDER BY day`,
        WSTART,
        WEND
      )
    );
    const akeys = ["day", "agent", "total"];
    assert.deepEqual(norm(newAuto, akeys), norm(oldAuto, akeys));

    await prisma.write((client) =>
      client.$transaction((tx) => rebuildSessionTurnBuckets(tx, ids))
    );
    const [{ c }] = await prisma.read((r) =>
      r.$queryRawUnsafe<{ c: number }[]>(
        "SELECT COUNT(*) AS c FROM session_turn_bucket"
      )
    );
    assert.equal(Number(c), 17);
  } finally {
    await close();
  }
});

test("backfill is race-free: ingest populating one session does not strand the rest", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await prisma.write(async (client) => {
      for (const id of ["old-a", "old-b"]) {
        await client.$executeRawUnsafe(
          "INSERT INTO sessions (id, status, started_at, ended_at, metadata) VALUES ($1,$2,$3,$4,$5)",
          id,
          "completed",
          "2026-07-01T00:00:00Z",
          "2026-07-01T01:00:00Z",
          JSON.stringify({
            entrypoint: "cli",
            messages: [{ role: "human", timestamp: "2026-07-01T10:00:00Z" }],
          })
        );
      }
    });

    await prisma.write((client) =>
      client.$transaction((tx) => rebuildSessionTurnBuckets(tx, ["old-a"]))
    );
    const before = await prisma.read((r) =>
      r.$queryRawUnsafe<{ session_id: string }[]>(
        "SELECT DISTINCT session_id FROM session_turn_bucket ORDER BY session_id"
      )
    );
    assert.deepEqual(
      before.map((b) => b.session_id),
      ["old-a"]
    );

    await backfillSessionTurnBuckets(prisma, () => undefined);

    const after = await prisma.read((r) =>
      r.$queryRawUnsafe<{ session_id: string }[]>(
        "SELECT DISTINCT session_id FROM session_turn_bucket ORDER BY session_id"
      )
    );
    assert.deepEqual(
      after.map((b) => b.session_id),
      ["old-a", "old-b"]
    );
  } finally {
    await close();
  }
});

test("ISS-5395: a still-open session keeps accruing buckets across incremental imports", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const id = "long-lived";
    const series: Record<string, unknown>[] = [
      tok("2026-08-05T02:36:50.140Z"),
      tok("2026-08-05T02:40:00.000Z"),
    ];
    const writeMetadata = async () => {
      await prisma.write((client) =>
        client.$executeRawUnsafe(
          `INSERT INTO sessions (id, status, started_at, metadata) VALUES ($1,$2,$3,$4)
           ON CONFLICT(id) DO UPDATE SET metadata = excluded.metadata`,
          id,
          "active",
          "2026-08-05T02:36:35.365Z",
          JSON.stringify({
            entrypoint: "cli",
            messages: [],
            tokenSeries: series,
          })
        )
      );
      await prisma.write(async (client) => {
        await client.$executeRawUnsafe(
          "DELETE FROM token_events WHERE session_id = $1",
          id
        );
        for (const entry of series) {
          await client.$executeRawUnsafe(
            `INSERT INTO token_events
               (session_id, model, created_at, input_tokens, output_tokens,
                cache_read_tokens, cache_write_tokens)
             VALUES ($1,$2,$3,1,1,0,0)`,
            id,
            "m",
            (entry as { timestamp: string }).timestamp
          );
        }
      });
      await prisma.write((client) =>
        client.$transaction((tx) => rebuildSessionTurnBuckets(tx, [id]))
      );
    };
    const agentTotal = async (): Promise<number> => {
      const [row] = await prisma.read((r) =>
        r.$queryRawUnsafe<{ n: number | bigint | null }[]>(
          "SELECT SUM(turn_count) AS n FROM session_turn_bucket WHERE session_id = $1 AND turn_kind = 'agent'",
          id
        )
      );
      return Number(row?.n ?? 0);
    };

    await writeMetadata();
    assert.equal(
      await agentTotal(),
      2,
      "first import materializes the buckets"
    );

    series.push(
      tok("2026-08-05T14:21:40.159Z", { subagentId: "agent-a" }),
      tok("2026-08-05T14:25:00.000Z", { subagentId: "agent-b" })
    );
    await writeMetadata();
    assert.equal(
      await agentTotal(),
      4,
      "a re-import of a still-open session must pick up the new round-trips"
    );

    series.push(
      tok("2026-08-06T09:00:00.000Z", { subagentId: "agent-a" }),
      tok("2026-08-06T09:05:00.000Z", { subagentId: "agent-c" }),
      tok("2026-08-06T09:10:00.000Z", { subagentId: "agent-c" })
    );
    await writeMetadata();
    assert.equal(await agentTotal(), 7);

    const days = await prisma.read((r) =>
      r.$queryRawUnsafe<{ day: string; n: number | bigint }[]>(
        `SELECT substr(ts,1,10) AS day, SUM(turn_count) AS n
         FROM session_turn_bucket WHERE session_id = $1 AND turn_kind = 'agent'
         GROUP BY day ORDER BY day`,
        id
      )
    );
    assert.deepEqual(
      days.map((d) => [d.day, Number(d.n)]),
      [
        ["2026-08-05", 4],
        ["2026-08-06", 3],
      ]
    );
  } finally {
    await close();
  }
});
