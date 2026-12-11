const ORIGINAL_TZ = process.env.TZ;
process.env.TZ = "America/Chicago";

import assert from "node:assert/strict";
import { afterAll, test } from "vitest";
import { deriveSessionTurnBuckets } from "../src/main/database/turn-buckets.js";
import {
  meta,
  NO_TOKEN_EVENTS,
  SYNCED_TOKEN_EVENTS,
  tokenRecord as ts,
} from "./session-turn-bucket-test-helpers.js";

afterAll(() => {
  if (ORIGINAL_TZ === undefined) {
    Reflect.deleteProperty(process.env, "TZ");
  } else {
    process.env.TZ = ORIGINAL_TZ;
  }
});

function underTimeZone<T>(tz: string, fn: () => T): T {
  const previous = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (previous === undefined) {
      Reflect.deleteProperty(process.env, "TZ");
    } else {
      process.env.TZ = previous;
    }
  }
}

const legacyAgentMeta = (timestamp: unknown) =>
  meta({
    entrypoint: "cli",
    messages: [{ role: "assistant", timestamp }],
    tokenSeries: [],
  });

test("ISS-8398: a zone-less instant is read as UTC, identically under any host TZ", () => {
  const fixture = legacyAgentMeta("2026-06-03T23:30:00");
  const expected = [
    {
      sessionId: "zl",
      ts: "2026-06-03T23:30:00.000Z",
      turnKind: "agent",
      turnCount: 1,
    },
  ];
  const utc = underTimeZone("UTC", () =>
    deriveSessionTurnBuckets("zl", fixture, NO_TOKEN_EVENTS)
  );
  const chicago = underTimeZone("America/Chicago", () =>
    deriveSessionTurnBuckets("zl", fixture, NO_TOKEN_EVENTS)
  );
  assert.deepEqual(
    utc,
    expected,
    "a UTC host buckets the instant the text names"
  );
  assert.deepEqual(
    chicago,
    expected,
    "a UTC-5 host buckets the SAME instant, not 05:30 the next day"
  );
  assert.deepEqual(chicago, utc, "no residual host-TZ dependence");
});

test("ISS-8398: every zone-less spelling the grammar admits is read as UTC", () => {
  const spellings: [string, string][] = [
    ["2026-06-03T23:30:00", "2026-06-03T23:30:00.000Z"],
    ["2026-06-03T23:30", "2026-06-03T23:30:00.000Z"],
    ["2026-06-03T23:30:00.5", "2026-06-03T23:30:00.500Z"],
    ["2026-06-03T23:30:00.123", "2026-06-03T23:30:00.123Z"],
  ];
  for (const [raw, expected] of spellings) {
    const rows = deriveSessionTurnBuckets(
      "sp",
      legacyAgentMeta(raw),
      NO_TOKEN_EVENTS
    );
    assert.deepEqual(
      rows,
      [
        {
          sessionId: "sp",
          ts: expected,
          turnKind: "agent",
          turnCount: 1,
        },
      ],
      `${raw} must be read as UTC`
    );
  }
});

test("ISS-8398: a zone-less instant crossing a UTC day boundary keeps the UTC day", () => {
  const rows = underTimeZone("Europe/Berlin", () =>
    deriveSessionTurnBuckets(
      "dl",
      legacyAgentMeta("2026-06-04T00:30:00"),
      NO_TOKEN_EVENTS
    )
  );
  assert.deepEqual(rows, [
    {
      sessionId: "dl",
      ts: "2026-06-04T00:30:00.000Z",
      turnKind: "agent",
      turnCount: 1,
    },
  ]);
});

test("ISS-8398: the widening is the LEGACY arm's only — $.tokenSeries still rejects zone-less", () => {
  const zoneLess = "2026-06-03T23:30:00";
  const viaMessages = deriveSessionTurnBuckets(
    "sc",
    legacyAgentMeta(zoneLess),
    NO_TOKEN_EVENTS
  );
  assert.deepEqual(viaMessages, [
    {
      sessionId: "sc",
      ts: "2026-06-03T23:30:00.000Z",
      turnKind: "agent",
      turnCount: 1,
    },
  ]);
  const viaSeries = deriveSessionTurnBuckets(
    "sc",
    meta({ entrypoint: "cli", tokenSeries: [ts(zoneLess)] }),
    SYNCED_TOKEN_EVENTS
  );
  assert.deepEqual(
    viaSeries,
    [],
    "the round-trip arm is untouched by ISS-8398"
  );
});

test("ISS-8398: the widening stops at the zone-less spelling", () => {
  const rejected: [string, string][] = [
    [
      "2026-06-03 23:30:00",
      "space separator: Postgres takes it, but it is outside the ECMA-262 Date Time String Format, so Date.parse is implementation-defined",
    ],
    [
      "2026-06-15T23:30:00+02:00",
      "offset-bearing: the cloud DISCARDS the offset and this side would convert it — one turn, two days. Reserved for a human ruling",
    ],
    ["2026-06-03T23:30:00z", "lowercase z is not the ISO designator"],
    [
      "2026-02-30T00:30:00",
      "a day that does not exist: Date.parse rolls it to March 2 while PostgreSQL refuses the row, so counting it puts a cell on a day the cloud has none for",
    ],
    [
      "2026-02-30T00:30:00.000Z",
      "the same roll-over on the Z spelling — the day check is the whole arm's, not just the newly-admitted spelling's",
    ],
    [
      "2026-02-29T10:00:00Z",
      "February 29 in a non-leap year — the check is a real calendar, not a digit-range test",
    ],
    [
      "0000-01-01T00:00:00",
      "year zero: JS represents it, but PostgreSQL's proleptic calendar has no year 0 — 1 BC is followed by 1 AD — so pg_input_is_valid refuses the row. Verified live against Postgres, which accepts 0001 and 0050",
    ],
    [
      "0000-06-03T23:30:00.000Z",
      "the same year-zero fork on the Z spelling — the calendar check is the whole arm's, not just the newly-admitted spelling's",
    ],
    ["", "empty string"],
    ["not-a-timestamp", "unparseable text"],
  ];
  for (const [raw, why] of rejected) {
    const rows = deriveSessionTurnBuckets(
      "bd",
      legacyAgentMeta(raw),
      NO_TOKEN_EVENTS
    );
    assert.deepEqual(
      rows.filter((r) => r.turnKind === "agent"),
      [],
      `${JSON.stringify(raw)} must contribute no agent cell — ${why}`
    );
  }
});

test("ISS-8398: the arm counts every instant PostgreSQL counts", () => {
  const accepted: [string, string][] = [
    ["2026-06-03T24:00:00Z", "2026-06-04T00:00:00.000Z"],
    ["0050-03-04T10:00:00Z", "0050-03-04T10:00:00.000Z"],
  ];
  for (const [raw, expected] of accepted) {
    const rows = deriveSessionTurnBuckets(
      "pg",
      legacyAgentMeta(raw),
      NO_TOKEN_EVENTS
    );
    assert.deepEqual(
      rows,
      [
        {
          sessionId: "pg",
          ts: expected,
          turnKind: "agent",
          turnCount: 1,
        },
      ],
      `${raw} is counted by the cloud and must be counted here`
    );
  }
});

test("ISS-8398: a zone-less and a Z spelling of ONE instant collapse to one row", () => {
  const rows = deriveSessionTurnBuckets(
    "cl",
    meta({
      entrypoint: "cli",
      tokenSeries: [],
      messages: [
        { role: "assistant", timestamp: "2026-06-03T23:30:00" },
        { role: "assistant", timestamp: "2026-06-03T23:30:00.000Z" },
      ],
    }),
    NO_TOKEN_EVENTS
  );
  assert.deepEqual(rows, [
    {
      sessionId: "cl",
      ts: "2026-06-03T23:30:00.000Z",
      turnKind: "agent",
      turnCount: 2,
    },
  ]);
});
