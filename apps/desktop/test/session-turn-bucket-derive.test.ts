process.env.TZ = "America/Chicago";

import assert from "node:assert/strict";
import { deriveAgentTurnTimestamps } from "@repo/lib/agent-sessions/agent-turn-timestamps.js";
import { deriveHumanTurnTimestamps } from "@repo/lib/agent-sessions/human-turn-timestamps.js";
import { test } from "vitest";
import { deriveSessionTurnBuckets } from "../src/main/database/turn-buckets.js";
import {
  meta,
  NO_TOKEN_EVENTS,
  SYNCED_TOKEN_EVENTS,
  tokenRecord as ts,
} from "./session-turn-bucket-test-helpers.js";

const CANONICAL_INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

test("interactive session: human from $.messages, agent from $.tokenSeries", () => {
  const rows = deriveSessionTurnBuckets(
    "s1",
    meta({
      entrypoint: "cli",
      messages: [
        { role: "human", timestamp: "2026-07-01T10:00:00Z" },
        { role: "assistant", timestamp: "2026-07-01T10:01:00Z" },
        { role: "assistant", timestamp: "2026-07-01T10:01:00Z" },
      ],
      tokenSeries: [ts("2026-07-01T10:01:00.000Z")],
    }),
    SYNCED_TOKEN_EVENTS
  );
  assert.deepEqual(rows, [
    {
      sessionId: "s1",
      ts: "2026-07-01T10:00:00Z",
      turnKind: "human",
      turnCount: 1,
    },
    {
      sessionId: "s1",
      ts: "2026-07-01T10:01:00.000Z",
      turnKind: "agent",
      turnCount: 1,
    },
  ]);
});

test("ISS-5395: subagent-attributed tokenSeries entries ROLL UP to the parent", () => {
  const rows = deriveSessionTurnBuckets(
    "sub",
    meta({
      entrypoint: "cli",
      messages: [],
      tokenSeries: [
        ts("2026-07-01T10:00:00.000Z"),
        { ...ts("2026-07-01T10:01:00.000Z"), subagentId: "agent-abc" },
        {
          ...ts("2026-07-01T10:02:00.000Z"),
          subagentId: "workflows__w__agent-x",
        },
        {
          ...ts("2026-07-01T10:03:00.000Z"),
          subagentId: "unattributed-subagent",
        },
        ts("2026-07-01T10:04:00.000Z"),
      ],
    }),
    SYNCED_TOKEN_EVENTS
  );
  const agent = rows
    .filter((r) => r.turnKind === "agent")
    .reduce((s, r) => s + r.turnCount, 0);
  assert.equal(agent, 5);
});

test("ISS-5395: a session whose work is ENTIRELY delegated is not lost", () => {
  const delegated = Array.from({ length: 40 }, (_, i) => ({
    ...ts(
      `2026-07-01T1${Math.floor(i / 10)}:${String(i % 10).padStart(2, "0")}:00.000Z`
    ),
    subagentId: `agent-${i % 7}`,
  }));
  const rows = deriveSessionTurnBuckets(
    "delegator",
    meta({ entrypoint: "cli", messages: [], tokenSeries: delegated }),
    SYNCED_TOKEN_EVENTS
  );
  const agent = rows
    .filter((r) => r.turnKind === "agent")
    .reduce((s, r) => s + r.turnCount, 0);
  assert.equal(agent, 40, "every delegated round-trip lands on the parent");
  assert.ok(
    rows.length > 0,
    "a busy delegating session must never derive an empty bucket set"
  );
});

test("ISS-5395: reconciliation — derived agent turns equal the round-trips present", () => {
  const series = [
    ts("2026-07-01T10:00:00.000Z"),
    { ...ts("2026-07-01T10:01:00.000Z"), subagentId: "agent-a" },
    { ...ts("2026-07-01T10:01:00.000Z"), subagentId: "agent-b" },
    ts("2026-07-01T10:02:00.000Z"),
    { ...ts("2026-07-01T10:03:00.000Z"), subagentId: "agent-a" },
    { ...ts("2026-07-01T10:04:00"), subagentId: "agent-c" },
  ];
  const expected = series.filter((e) =>
    CANONICAL_INSTANT_RE.test(String(e.timestamp))
  ).length;
  const derived = deriveSessionTurnBuckets(
    "recon",
    meta({ entrypoint: "cli", messages: [], tokenSeries: series }),
    SYNCED_TOKEN_EVENTS
  )
    .filter((r) => r.turnKind === "agent")
    .reduce((s, r) => s + r.turnCount, 0);
  assert.equal(derived, expected);
  assert.equal(expected, 5, "the fixture must actually exercise the drop path");
});

test("ISS-5395: a genuine zero still derives zero", () => {
  for (const tokenSeries of [[], undefined, "not-an-array", 7]) {
    const rows = deriveSessionTurnBuckets(
      "empty",
      meta({
        entrypoint: "cli",
        messages: [],
        ...(tokenSeries === undefined ? {} : { tokenSeries }),
      }),
      SYNCED_TOKEN_EVENTS
    );
    assert.deepEqual(
      rows.filter((r) => r.turnKind === "agent"),
      [],
      `tokenSeries=${JSON.stringify(tokenSeries)} must derive a true zero`
    );
  }
});

test("ISS-5395: activity on day 1 and day 2 yields buckets on BOTH days", () => {
  const rows = deriveSessionTurnBuckets(
    "twoday",
    meta({
      entrypoint: "cli",
      messages: [],
      tokenSeries: [
        { ...ts("2026-08-05T02:36:50.140Z"), subagentId: "agent-a" },
        ts("2026-08-05T03:00:00.000Z"),
        { ...ts("2026-08-06T14:21:40.159Z"), subagentId: "agent-b" },
        { ...ts("2026-08-06T18:00:00.000Z"), subagentId: "agent-c" },
      ],
    }),
    SYNCED_TOKEN_EVENTS
  );
  const byDay = new Map<string, number>();
  for (const row of rows.filter((r) => r.turnKind === "agent")) {
    byDay.set(
      row.ts.slice(0, 10),
      (byDay.get(row.ts.slice(0, 10)) ?? 0) + row.turnCount
    );
  }
  assert.deepEqual([...byDay.entries()].sort(), [
    ["2026-08-05", 2],
    ["2026-08-06", 2],
  ]);
});

test("headless: suppression still works, and agent rows come from tokenSeries", () => {
  for (const entrypoint of [
    "sdk-cli",
    "SDK-TS",
    "codex_exec",
    "claude-codex-exec",
    "some-EXEC-runner",
  ]) {
    const rows = deriveSessionTurnBuckets(
      "h",
      meta({
        entrypoint,
        messages: [{ role: "human", timestamp: "2026-07-02T09:00:00Z" }],
        tokenSeries: [ts("2026-07-02T09:01:00.000Z")],
      }),
      SYNCED_TOKEN_EVENTS
    );
    assert.equal(
      rows.filter((r) => r.turnKind === "human").length,
      0,
      `entrypoint ${entrypoint}: headless human turn must NOT produce a human row`
    );
    assert.equal(
      rows.filter((r) => r.turnKind === "agent").length,
      1,
      `entrypoint ${entrypoint}: agent row must come from tokenSeries`
    );
  }
  const bypass = deriveSessionTurnBuckets(
    "b",
    meta({
      entrypoint: "cli",
      permissionMode: "bypassPermissions",
      messages: [{ role: "human", timestamp: "2026-07-02T09:00:00Z" }],
    }),
    false
  );
  assert.deepEqual(
    bypass,
    [
      {
        sessionId: "b",
        ts: "2026-07-02T09:00:00.000Z",
        turnKind: "agent",
        turnCount: 1,
      },
    ],
    "bypassPermissions suppresses the human row and promotes the turn to agent"
  );
  for (const entrypoint of ["codex_sdk_ts", "codex-tui", "codex_vscode"]) {
    const [interactive] = deriveSessionTurnBuckets(
      "i",
      meta({
        entrypoint,
        messages: [{ role: "human", timestamp: "2026-07-02T09:00:00Z" }],
      }),
      false
    );
    assert.equal(
      interactive?.turnKind,
      "human",
      `entrypoint ${entrypoint} must stay interactive`
    );
  }
});

test("FEA-3597: tokenSeries populated + $.messages ABSENT still yields agent rows", () => {
  for (const messages of [undefined, "nope", 42, null]) {
    const rows = deriveSessionTurnBuckets(
      "m",
      meta({
        entrypoint: "cli",
        ...(messages === undefined ? {} : { messages }),
        tokenSeries: [ts("2026-07-01T10:00:00.000Z")],
      }),
      SYNCED_TOKEN_EVENTS
    );
    assert.equal(
      rows.filter((r) => r.turnKind === "agent").length,
      1,
      `messages=${JSON.stringify(messages)} must not suppress agent rows`
    );
  }
});

test("ISS-8259: synthesized token events suppress the fallback", () => {
  const messages = [
    { role: "assistant", timestamp: "2026-07-01T10:01:00.000Z" },
  ];
  const suppressed = deriveSessionTurnBuckets(
    "syn",
    meta({ entrypoint: "cli", messages, tokenSeries: [] }),
    true
  );
  assert.deepEqual(suppressed, [], "token events present ⇒ no fallback rows");
  const counted = deriveSessionTurnBuckets(
    "syn",
    meta({ entrypoint: "cli", messages, tokenSeries: [] }),
    false
  );
  assert.equal(
    counted.filter((r) => r.turnKind === "agent").length,
    1,
    "the flag is load-bearing, not decorative"
  );
});

test("ISS-8259: an OFFSET-bearing instant is rejected by the fallback only", () => {
  const offset = "2026-06-15T23:30:00+02:00";
  const viaMessages = deriveSessionTurnBuckets(
    "off",
    meta({
      entrypoint: "cli",
      messages: [{ role: "assistant", timestamp: offset }],
      tokenSeries: [],
    }),
    false
  );
  assert.deepEqual(viaMessages, [], "offset form contributes no fallback cell");
  const viaSeries = deriveSessionTurnBuckets(
    "off",
    meta({ entrypoint: "cli", tokenSeries: [ts(offset)] }),
    SYNCED_TOKEN_EVENTS
  );
  assert.deepEqual(viaSeries, [
    {
      sessionId: "off",
      ts: "2026-06-15T21:30:00.000Z",
      turnKind: "agent",
      turnCount: 1,
    },
  ]);
});

test("ISS-8259: the fallback NORMALIZES a non-canonical instant", () => {
  const rows = deriveSessionTurnBuckets(
    "norm",
    meta({
      entrypoint: "cli",
      messages: [{ role: "assistant", timestamp: "2026-07-01T10:01:00Z" }],
      tokenSeries: [],
    }),
    false
  );
  assert.deepEqual(rows, [
    {
      sessionId: "norm",
      ts: "2026-07-01T10:01:00.000Z",
      turnKind: "agent",
      turnCount: 1,
    },
  ]);
});

test("ISS-8259: messages present + tokenSeries EMPTY falls back to $.messages", () => {
  const rows = deriveSessionTurnBuckets(
    "z",
    meta({
      entrypoint: "cli",
      messages: [
        { role: "human", timestamp: "2026-07-01T10:00:00Z" },
        { role: "assistant", timestamp: "2026-07-01T10:01:00Z" },
      ],
      tokenSeries: [],
    }),
    false
  );
  assert.deepEqual(rows, [
    {
      sessionId: "z",
      ts: "2026-07-01T10:00:00Z",
      turnKind: "human",
      turnCount: 1,
    },
    {
      sessionId: "z",
      ts: "2026-07-01T10:01:00.000Z",
      turnKind: "agent",
      turnCount: 1,
    },
  ]);
});

test("ISS-8259: a POPULATED tokenSeries keeps $.messages off the agent half", () => {
  const rows = deriveSessionTurnBuckets(
    "d",
    meta({
      entrypoint: "cli",
      messages: [
        { role: "assistant", timestamp: "2026-07-01T10:01:00.000Z" },
        { role: "assistant", timestamp: "2026-07-01T10:01:00.000Z" },
        { role: "assistant", timestamp: "2026-07-01T10:01:00.000Z" },
      ],
      tokenSeries: [ts("2026-07-01T10:01:00.000Z")],
    }),
    SYNCED_TOKEN_EVENTS
  );
  assert.deepEqual(rows, [
    {
      sessionId: "d",
      ts: "2026-07-01T10:01:00.000Z",
      turnKind: "agent",
      turnCount: 1,
    },
  ]);
});

test("ISS-8259: the fallback's exclusions match the cloud's jsonb predicate", () => {
  const rows = deriveSessionTurnBuckets(
    "x",
    meta({
      entrypoint: "cli",
      messages: [
        { role: "tool", timestamp: "2026-07-06T09:00:00.000Z" },
        { role: "human", timestamp: "2026-07-06T09:01:00.000Z" },
        { role: "assistant", timestamp: 1_781_000_000_000 },
        { role: "assistant", timestamp: "not-a-timestamp" },
        { role: "assistant" },
        ["not-an-object"],
        null,
      ],
      tokenSeries: [],
    }),
    false
  );
  assert.deepEqual(
    rows.filter((r) => r.turnKind === "agent"),
    [],
    "no excluded element may reach the agent half"
  );
  assert.equal(
    rows.filter((r) => r.turnKind === "human").length,
    1,
    "the non-headless human row is still counted as Human"
  );
});

test("FEA-3597: ambiguous timestamps are REJECTED; unambiguous ones are NORMALIZED", () => {
  for (const raw of [
    "2026-07-01T12:00:00.000Z",
    "2026-07-01T12:00:00Z",
    "2026-07-01T07:00:00-05:00",
    "2026-07-01T14:00:00+02:00",
  ]) {
    const [row] = deriveSessionTurnBuckets(
      "ok",
      meta({ entrypoint: "cli", tokenSeries: [ts(raw)] }),
      SYNCED_TOKEN_EVENTS
    );
    assert.equal(
      row?.ts,
      "2026-07-01T12:00:00.000Z",
      `${raw} must normalize to the canonical instant`
    );
  }
  for (const raw of [
    "2026-07-01T12:00:00",
    "2026-07-01 12:00:00",
    "01/02/2026",
    "July 1, 2026",
    "2026-13-45T99:99:99.000Z",
    "garbage",
    "",
  ]) {
    const rows = deriveSessionTurnBuckets(
      "bad",
      meta({ entrypoint: "cli", tokenSeries: [ts(raw)] }),
      SYNCED_TOKEN_EVENTS
    );
    assert.deepEqual(rows, [], `${JSON.stringify(raw)} must be rejected`);
  }
  assert.deepEqual(
    deriveSessionTurnBuckets(
      "num",
      meta({ entrypoint: "cli", tokenSeries: [{ ...ts(""), timestamp: 1 }] }),
      SYNCED_TOKEN_EVENTS
    ),
    []
  );
});

test("FEA-3597: entries normalizing to the same instant collapse, preserving the sum", () => {
  const rows = deriveSessionTurnBuckets(
    "c",
    meta({
      entrypoint: "cli",
      tokenSeries: [
        ts("2026-07-01T12:00:00.000Z"),
        ts("2026-07-01T12:00:00Z"),
        ts("2026-07-01T07:00:00-05:00"),
      ],
    }),
    SYNCED_TOKEN_EVENTS
  );
  assert.deepEqual(rows, [
    {
      sessionId: "c",
      ts: "2026-07-01T12:00:00.000Z",
      turnKind: "agent",
      turnCount: 3,
    },
  ]);
});

test("cursor shared-timestamp pileup collapses onto one ts", () => {
  const rows = deriveSessionTurnBuckets(
    "cur",
    meta({
      entrypoint: "cursor",
      tokenSeries: Array.from({ length: 25 }, () =>
        ts("2026-07-01T12:00:00.000Z")
      ),
    }),
    SYNCED_TOKEN_EVENTS
  );
  assert.deepEqual(rows, [
    {
      sessionId: "cur",
      ts: "2026-07-01T12:00:00.000Z",
      turnKind: "agent",
      turnCount: 25,
    },
  ]);
});

test("duplicate (ts, kind) collapse into turnCount", () => {
  const rows = deriveSessionTurnBuckets(
    "d",
    meta({
      entrypoint: "cli",
      tokenSeries: [
        ts("2026-07-01T10:16:00.000Z"),
        ts("2026-07-01T10:16:00.000Z"),
        ts("2026-07-01T10:16:00.000Z"),
      ],
    }),
    SYNCED_TOKEN_EVENTS
  );
  assert.deepEqual(rows, [
    {
      sessionId: "d",
      ts: "2026-07-01T10:16:00.000Z",
      turnKind: "agent",
      turnCount: 3,
    },
  ]);
});

test("excludes non-qualifying elements (role, missing ts, non-object)", () => {
  const rows = deriveSessionTurnBuckets(
    "x",
    meta({
      entrypoint: "cli",
      messages: [
        { role: "tool", timestamp: "2026-07-01T10:00:00Z" },
        { role: "assistant", timestamp: "2026-07-01T10:00:00Z" },
        { role: "human" },
        { role: "human", timestamp: null },
        "a-string-primitive",
        ["nested", "array"],
        42,
        null,
        { role: "human", timestamp: "2026-07-01T10:05:00Z" },
      ],
      tokenSeries: ["a-string-primitive", null, 42, { model: "m" }],
    }),
    SYNCED_TOKEN_EVENTS
  );
  assert.deepEqual(rows, [
    {
      sessionId: "x",
      ts: "2026-07-01T10:05:00Z",
      turnKind: "human",
      turnCount: 1,
    },
  ]);
});

test("malformed / absent / non-array metadata yields [] (never throws)", () => {
  assert.deepEqual(deriveSessionTurnBuckets("a", null, false), []);
  assert.deepEqual(deriveSessionTurnBuckets("b", "", false), []);
  assert.deepEqual(deriveSessionTurnBuckets("c", "{not valid json", false), []);
  assert.deepEqual(deriveSessionTurnBuckets("d", "[]", false), []);
  assert.deepEqual(deriveSessionTurnBuckets("e", "{}", false), []);
  assert.deepEqual(
    deriveSessionTurnBuckets("f", meta({ entrypoint: "cli" }), false),
    []
  );
  assert.deepEqual(
    deriveSessionTurnBuckets(
      "g",
      meta({ entrypoint: "cli", messages: "nope", tokenSeries: "nope" }),
      SYNCED_TOKEN_EVENTS
    ),
    []
  );
});

test("human numeric timestamp is coerced to string (stored verbatim as TEXT)", () => {
  const [row] = deriveSessionTurnBuckets(
    "n",
    meta({
      entrypoint: "cli",
      messages: [{ role: "human", timestamp: 1_720_000_000 }],
    }),
    false
  );
  assert.equal(row?.ts, "1720000000");
});

test("crash repro: a 5,000-entry session derives without json_each and stays fast", () => {
  const messages: Record<string, unknown>[] = [];
  const tokenSeries: Record<string, unknown>[] = [];
  for (let i = 0; i < 2500; i++) {
    const minute = String(i % 60).padStart(2, "0");
    messages.push({
      role: "human",
      timestamp: `2026-07-01T10:${minute}:00Z`,
      content: "x".repeat(512),
    });
    tokenSeries.push(ts(`2026-07-01T10:${minute}:00.000Z`));
  }
  const rows = deriveSessionTurnBuckets(
    "big",
    meta({ entrypoint: "cli", messages, tokenSeries }),
    SYNCED_TOKEN_EVENTS
  );

  const total = rows.reduce((sum, r) => sum + r.turnCount, 0);
  assert.equal(total, 5000);
  assert.ok(
    rows.length <= 120,
    `expected <=120 aggregated rows, got ${rows.length}`
  );
  const humans = rows
    .filter((r) => r.turnKind === "human")
    .reduce((s, r) => s + r.turnCount, 0);
  const agents = rows
    .filter((r) => r.turnKind === "agent")
    .reduce((s, r) => s + r.turnCount, 0);
  assert.equal(humans, 2500);
  assert.equal(agents, 2500);
});

test("ISS-7896: the derived key length equals this derivation's own human rows", () => {
  const messages = [
    ...Array.from({ length: 250 }, (_, i) => ({
      role: "human",
      timestamp: `2026-06-15T${String(i % 24).padStart(2, "0")}:00:00.000Z`,
    })),
    { role: "assistant", timestamp: "2026-06-15T23:00:00.000Z" },
  ];
  const metadataText = JSON.stringify({ entrypoint: "cli", messages });

  const bucketedHumans = deriveSessionTurnBuckets("s1", metadataText, false)
    .filter((row) => row.turnKind === "human")
    .reduce((sum, row) => sum + row.turnCount, 0);
  const derived = deriveHumanTurnTimestamps(JSON.parse(metadataText));

  assert.equal(bucketedHumans, 250);
  assert.equal(derived?.length, bucketedHumans);
});

test("ISS-7896: a headless session yields no human rows and an empty derived key", () => {
  const metadataText = JSON.stringify({
    entrypoint: "codex exec",
    messages: [{ role: "human", timestamp: "2026-06-15T10:00:00.000Z" }],
  });

  const bucketedHumans = deriveSessionTurnBuckets(
    "s1",
    metadataText,
    false
  ).filter((row) => row.turnKind === "human");
  assert.equal(bucketedHumans.length, 0);
  assert.deepEqual(deriveHumanTurnTimestamps(JSON.parse(metadataText)), []);
});

test("ISS-9864: the legacy arm reads the WHOLE local array, not the cloud's old 100-message window", () => {
  const messages = Array.from({ length: 150 }, (_, i) => ({
    role: "assistant",
    timestamp: `2026-07-01T10:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`,
  }));
  const rows = deriveSessionTurnBuckets(
    "uncapped",
    meta({ entrypoint: "cli", messages, tokenSeries: [] }),
    NO_TOKEN_EVENTS
  );
  const agent = rows
    .filter((r) => r.turnKind === "agent")
    .reduce((sum, r) => sum + r.turnCount, 0);
  assert.equal(agent, 150);
});

test("ISS-9864: the derived agent key length equals this derivation's own agent rows", () => {
  const messages = [
    ...Array.from({ length: 250 }, (_, i) => ({
      role: "assistant",
      timestamp: `2026-06-15T${String(i % 24).padStart(2, "0")}:${String(Math.floor(i / 24)).padStart(2, "0")}:00.000Z`,
    })),
    { role: "human", timestamp: "2026-06-15T23:00:00.000Z" },
    { role: "tool", timestamp: "2026-06-15T23:00:00.000Z" },
    {
      role: "assistant",
      timestamp: "2026-06-15T23:30:00.000Z",
      isForkReplayed: true,
    },
  ];
  for (const entrypoint of ["cli", "codex exec"]) {
    const metadataText = JSON.stringify({ entrypoint, messages });
    const bucketedAgents = deriveSessionTurnBuckets(
      "s1",
      metadataText,
      NO_TOKEN_EVENTS
    )
      .filter((row) => row.turnKind === "agent")
      .reduce((sum, row) => sum + row.turnCount, 0);
    const derived = deriveAgentTurnTimestamps(JSON.parse(metadataText));
    assert.equal(bucketedAgents, entrypoint === "cli" ? 250 : 251, entrypoint);
    assert.equal(derived?.length, bucketedAgents, entrypoint);
  }
});

test("ISS-8259: token events choose the ROUND-TRIP basis, absence chooses $.messages", () => {
  const metadata = meta({
    entrypoint: "cli",
    messages: [
      { role: "assistant", timestamp: "2026-07-01T10:00:00.000Z" },
      { role: "assistant", timestamp: "2026-07-01T10:05:00.000Z" },
      { role: "assistant", timestamp: "2026-07-01T10:09:00.000Z" },
    ],
    tokenSeries: [ts("2026-07-01T10:01:00.000Z")],
  });
  const agentTotal = (hasTokenEvents: boolean) =>
    deriveSessionTurnBuckets("mixed", metadata, hasTokenEvents)
      .filter((r) => r.turnKind === "agent")
      .reduce((sum, r) => sum + r.turnCount, 0);

  assert.equal(agentTotal(SYNCED_TOKEN_EVENTS), 1);
  assert.equal(agentTotal(NO_TOKEN_EVENTS), 3);
});
