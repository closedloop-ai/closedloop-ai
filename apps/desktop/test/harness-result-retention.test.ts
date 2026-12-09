import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "vitest";
import {
  describeHarnessResultRetention,
  findLastResultEnvelopeLine,
  HarnessResultEnvelopeStore,
  type HarnessResultRetentionOutcome,
  HarnessResultRetentionStatus,
  retainHarnessResultEnvelope,
} from "../src/main/cost/harness-result-retention.js";
import { parseHarnessResult } from "../src/main/cost/token-usage.js";
import { HarnessResultEnvelopeDropReason } from "../src/main/telemetry/telemetry-protocol.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

const tempDirs: string[] = [];
const FIXED_NOW_MS = 1_787_270_400_000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

afterEach(() => {
  nodeTestTimers.reset();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeCapture(lines: string[]): string {
  const dir = makeTempDir("harness-result-capture-");
  fs.writeFileSync(
    path.join(dir, "claude-output.jsonl"),
    `${lines.join("\n")}\n`,
    "utf-8"
  );
  return dir;
}

function makeStore(options?: {
  retentionDays?: number;
  maxEntries?: number;
  maxTotalBytes?: number;
}): HarnessResultEnvelopeStore {
  return new HarnessResultEnvelopeStore({
    cwd: makeTempDir("harness-result-store-"),
    name: "test-harness-result-envelopes",
    ...options,
  });
}

test("retains the result envelope verbatim, byte for byte", () => {
  const rawEnvelope =
    '{ "type":"result",  "total_cost_usd": 0.4212,   "num_turns":7 }';
  const dir = makeCapture([
    JSON.stringify({
      type: "assistant",
      message: { model: "claude-opus-4-6" },
    }),
    rawEnvelope,
  ]);
  const store = makeStore();

  const outcome = retainHarnessResultEnvelope(dir, "loop-verbatim", { store });

  assert.equal(outcome.status, HarnessResultRetentionStatus.Retained);
  assert.equal(store.getByLoopId("loop-verbatim")?.rawEnvelope, rawEnvelope);
});

test("the cost survives a narrowing parse that rejects it", () => {
  const dir = makeCapture([
    JSON.stringify({
      type: "result",
      total_cost_usd: "0.4212",
      num_turns: 7,
    }),
  ]);
  const store = makeStore();

  const outcome = retainHarnessResultEnvelope(dir, "loop-rejected", { store });

  assert.equal(
    parseHarnessResult(dir)?.totalCostUsd,
    null,
    "precondition: the narrowing parse must reject this cost"
  );
  assert.equal(outcome.status, HarnessResultRetentionStatus.Retained);
  const retained = store.getByLoopId("loop-rejected");
  assert.ok(retained);
  const reparsed = JSON.parse(retained.rawEnvelope) as Record<string, unknown>;
  assert.equal(
    reparsed.total_cost_usd,
    "0.4212",
    "the authoritative figure must remain recoverable from the retained line"
  );
});

test("the LAST envelope wins when a reused work dir appends a retry", () => {
  const dir = makeCapture([
    JSON.stringify({ type: "result", total_cost_usd: 0.11 }),
    JSON.stringify({ type: "assistant", message: {} }),
    JSON.stringify({ type: "result", total_cost_usd: 0.99 }),
  ]);
  const store = makeStore();

  retainHarnessResultEnvelope(dir, "loop-retry", { store });

  const retained = store.getByLoopId("loop-retry");
  assert.ok(retained);
  const reparsed = JSON.parse(retained.rawEnvelope) as Record<string, unknown>;
  assert.equal(reparsed.total_cost_usd, 0.99);
});

test("a Codex capture retains nothing, with no per-harness branch", () => {
  const dir = makeCapture([
    JSON.stringify({
      type: "item.started",
      item: { id: "i1", type: "command" },
    }),
    JSON.stringify({
      type: "turn.completed",
      usage: { input_tokens: 10, output_tokens: 4 },
    }),
  ]);
  const store = makeStore();

  const outcome = retainHarnessResultEnvelope(dir, "loop-codex", { store });

  assert.equal(outcome.status, HarnessResultRetentionStatus.NoEnvelope);
  assert.equal(outcome.envelopeBytes, 0);
  assert.equal(store.list().length, 0);
});

test("a missing capture resolves to a status instead of throwing", () => {
  const dir = makeTempDir("harness-result-empty-");
  const store = makeStore();

  const outcome = retainHarnessResultEnvelope(dir, "loop-missing", { store });

  assert.equal(outcome.status, HarnessResultRetentionStatus.CaptureMissing);
  assert.equal(store.list().length, 0);
});

test("an unreadable capture is reported apart from a missing one", () => {
  const dir = makeCapture([JSON.stringify({ type: "result" })]);
  const capturePath = path.join(dir, "claude-output.jsonl");
  fs.chmodSync(capturePath, 0o000);
  const store = makeStore();

  try {
    const outcome = retainHarnessResultEnvelope(dir, "loop-unreadable", {
      store,
    });
    assert.equal(
      outcome.status,
      HarnessResultRetentionStatus.CaptureUnreadable
    );
    assert.equal(store.list().length, 0);
  } finally {
    fs.chmodSync(capturePath, 0o600);
  }
});

test("a store that rejects the write resolves to retention_failed", () => {
  const dir = makeCapture([JSON.stringify({ type: "result" })]);
  const failing = {
    retain(): number {
      throw new Error("disk full");
    },
  } as unknown as HarnessResultEnvelopeStore;

  const outcome = retainHarnessResultEnvelope(dir, "loop-failed", {
    store: failing,
  });

  assert.equal(outcome.status, HarnessResultRetentionStatus.RetentionFailed);
});

test("malformed lines around the envelope never hide it", () => {
  const rawEnvelope = JSON.stringify({ type: "result", total_cost_usd: 1.5 });
  const content = ["not json at all", "", "null", "[]", rawEnvelope, "{"].join(
    "\n"
  );

  assert.equal(findLastResultEnvelopeLine(content), rawEnvelope);
});

const OUTCOME_KEYS = {
  loopId: true,
  status: true,
  envelopeBytes: true,
  retainedEntries: true,
} as const satisfies Record<keyof HarnessResultRetentionOutcome, true>;

const RETENTION_STATUSES: readonly string[] = Object.values(
  HarnessResultRetentionStatus
);

function collectStrings(value: unknown, found: string[]): void {
  if (typeof value === "string") {
    found.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectStrings(item, found);
    }
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) {
      collectStrings(item, found);
    }
  }
}

test("no retained content reaches the outcome or the log seam", () => {
  const secret = "SECRET-PROMPT-CONTENT-9f2b";
  const dir = makeCapture([
    JSON.stringify({
      type: "result",
      total_cost_usd: 0.5,
      result: `here is the file you asked for: ${secret}`,
    }),
  ]);
  const store = makeStore();

  const outcome = retainHarnessResultEnvelope(dir, "loop-privacy", { store });
  const rendered = describeHarnessResultRetention(outcome);

  assert.equal(outcome.status, HarnessResultRetentionStatus.Retained);
  assert.ok(
    store.getByLoopId("loop-privacy")?.rawEnvelope.includes(secret),
    "positive control: durable storage must hold the content"
  );

  assert.deepEqual(
    Object.keys(outcome).sort(),
    Object.keys(OUTCOME_KEYS).sort(),
    "the outcome must carry exactly the guarded keys"
  );
  const strings: string[] = [];
  collectStrings(outcome, strings);
  for (const value of strings) {
    assert.ok(
      value === "loop-privacy" || RETENTION_STATUSES.includes(value),
      `outcome carried a string that is neither a supplied id nor a closed-enum member: ${value}`
    );
  }
  assert.ok(
    !rendered.includes(secret),
    "the log rendering must not carry retained content"
  );
});

test("the retention window evicts envelopes past it", () => {
  nodeTestTimers.enable(["Date"], { now: FIXED_NOW_MS });
  const cwd = makeTempDir("harness-result-ttl-");
  const store = new HarnessResultEnvelopeStore({
    cwd,
    name: "ttl-store",
    retentionDays: 90,
  });
  const dir = makeCapture([JSON.stringify({ type: "result" })]);

  retainHarnessResultEnvelope(dir, "loop-old", { store });
  assert.equal(
    store.list().length,
    1,
    "precondition: the envelope is retained"
  );

  nodeTestTimers.tick(89 * MS_PER_DAY);
  retainHarnessResultEnvelope(dir, "loop-fresh", { store });
  assert.deepEqual(
    store
      .list()
      .map((held) => held.loopId)
      .sort(),
    ["loop-fresh", "loop-old"],
    "inside the window both survive"
  );

  nodeTestTimers.tick(2 * MS_PER_DAY);
  retainHarnessResultEnvelope(dir, "loop-newest", { store });
  assert.deepEqual(
    store
      .list()
      .map((held) => held.loopId)
      .sort(),
    ["loop-fresh", "loop-newest"],
    "the envelope past 90 days is evicted"
  );
});

test("the entry cap evicts the oldest envelope", () => {
  nodeTestTimers.enable(["Date"], { now: FIXED_NOW_MS });
  const store = makeStore({ maxEntries: 2 });
  const dir = makeCapture([JSON.stringify({ type: "result" })]);

  retainHarnessResultEnvelope(dir, "loop-1", { store });
  nodeTestTimers.tick(1000);
  retainHarnessResultEnvelope(dir, "loop-2", { store });
  nodeTestTimers.tick(1000);
  const outcome = retainHarnessResultEnvelope(dir, "loop-3", { store });

  assert.equal(outcome.retainedEntries, 2);
  assert.deepEqual(
    store.list().map((held) => held.loopId),
    ["loop-3", "loop-2"],
    "newest kept, oldest evicted"
  );
});

test("the byte budget evicts oldest first and never the newest envelope", () => {
  nodeTestTimers.enable(["Date"], { now: FIXED_NOW_MS });
  const rawEnvelope = JSON.stringify({
    type: "result",
    result: "x".repeat(4000),
  });
  const dir = makeCapture([rawEnvelope]);
  const store = makeStore({ maxTotalBytes: rawEnvelope.length + 10 });

  retainHarnessResultEnvelope(dir, "loop-a", { store });
  nodeTestTimers.tick(1000);
  retainHarnessResultEnvelope(dir, "loop-b", { store });

  assert.deepEqual(
    store.list().map((held) => held.loopId),
    ["loop-b"]
  );
  assert.equal(store.getByLoopId("loop-b")?.rawEnvelope, rawEnvelope);
});

test("an envelope larger than the whole byte budget is still retained", () => {
  const rawEnvelope = JSON.stringify({
    type: "result",
    result: "x".repeat(4000),
  });
  const dir = makeCapture([rawEnvelope]);
  const store = makeStore({ maxTotalBytes: 1 });

  const outcome = retainHarnessResultEnvelope(dir, "loop-oversized", { store });

  assert.equal(outcome.status, HarnessResultRetentionStatus.Retained);
  assert.equal(outcome.retainedEntries, 1);
  assert.equal(store.getByLoopId("loop-oversized")?.rawEnvelope, rawEnvelope);
});

test("a re-run of the same loop replaces its envelope instead of duplicating", () => {
  const store = makeStore();
  const first = makeCapture([
    JSON.stringify({ type: "result", total_cost_usd: 0.1 }),
  ]);
  const second = makeCapture([
    JSON.stringify({ type: "result", total_cost_usd: 0.2 }),
  ]);

  retainHarnessResultEnvelope(first, "loop-same", { store });
  retainHarnessResultEnvelope(second, "loop-same", { store });

  assert.equal(store.list().length, 1);
  const reparsed = JSON.parse(
    store.getByLoopId("loop-same")?.rawEnvelope ?? "{}"
  ) as Record<string, unknown>;
  assert.equal(reparsed.total_cost_usd, 0.2);
});

test("envelopes survive a process restart and corrupt rows are dropped on load", () => {
  const cwd = makeTempDir("harness-result-durable-");
  const dir = makeCapture([
    JSON.stringify({ type: "result", total_cost_usd: 0.77 }),
  ]);
  const first = new HarnessResultEnvelopeStore({ cwd, name: "durable-store" });
  retainHarnessResultEnvelope(dir, "loop-durable", { store: first });

  const storeFile = path.join(cwd, "durable-store.json");
  const persisted = JSON.parse(fs.readFileSync(storeFile, "utf-8")) as {
    envelopes: unknown[];
  };
  persisted.envelopes.push({ loopId: "", retainedAtMs: "nope" });
  fs.writeFileSync(storeFile, JSON.stringify(persisted), "utf-8");

  const reloaded = new HarnessResultEnvelopeStore({
    cwd,
    name: "durable-store",
    reportDropped: () => undefined,
  });

  assert.equal(reloaded.list().length, 1);
  const reparsed = JSON.parse(
    reloaded.getByLoopId("loop-durable")?.rawEnvelope ?? "{}"
  ) as Record<string, unknown>;
  assert.equal(reparsed.total_cost_usd, 0.77);
});

test("a row written by a newer build with an extra field is still recovered", () => {
  const cwd = makeTempDir("harness-result-forward-");
  const storeFile = path.join(cwd, "forward-store.json");
  const rawEnvelope = JSON.stringify({ type: "result", total_cost_usd: 0.33 });
  fs.writeFileSync(
    storeFile,
    JSON.stringify({
      envelopes: [
        {
          loopId: "loop-forward",
          retainedAtMs: FIXED_NOW_MS,
          rawEnvelope,
          harnessVersion: "a field this build has never heard of",
        },
      ],
    }),
    "utf-8"
  );

  const drops: { reason: string; count: number }[] = [];
  const store = new HarnessResultEnvelopeStore({
    cwd,
    name: "forward-store",
    now: () => FIXED_NOW_MS,
    reportDropped: (input) => drops.push(input),
  });

  assert.equal(store.getByLoopId("loop-forward")?.rawEnvelope, rawEnvelope);
  assert.deepEqual(drops, [], "a forward-compatible row is not a corrupt row");
});

test("corrupt persisted rows reach the monitored signal before the rewrite", () => {
  const cwd = makeTempDir("harness-result-corrupt-");
  const storeFile = path.join(cwd, "corrupt-store.json");
  fs.writeFileSync(
    storeFile,
    JSON.stringify({
      envelopes: [
        { loopId: "", retainedAtMs: 1, rawEnvelope: "x" },
        { loopId: "loop-a", retainedAtMs: -1, rawEnvelope: "x" },
        { loopId: "loop-b", retainedAtMs: 1, rawEnvelope: "" },
        { loopId: "loop-ok", retainedAtMs: FIXED_NOW_MS, rawEnvelope: "{}" },
      ],
    }),
    "utf-8"
  );

  const drops: { reason: string; count: number }[] = [];
  const store = new HarnessResultEnvelopeStore({
    cwd,
    name: "corrupt-store",
    now: () => FIXED_NOW_MS,
    reportDropped: (input) => drops.push(input),
  });

  assert.deepEqual(drops, [
    { reason: HarnessResultEnvelopeDropReason.CorruptPersistedRow, count: 3 },
  ]);
  assert.deepEqual(
    store.list().map((held) => held.loopId),
    ["loop-ok"],
    "the valid row is kept; a partially-corrupt store is never persisted whole"
  );
});

test("a clean load reports no drop at all", () => {
  const cwd = makeTempDir("harness-result-clean-");
  fs.writeFileSync(
    path.join(cwd, "clean-store.json"),
    JSON.stringify({
      envelopes: [
        { loopId: "loop-ok", retainedAtMs: FIXED_NOW_MS, rawEnvelope: "{}" },
      ],
    }),
    "utf-8"
  );

  const drops: unknown[] = [];
  new HarnessResultEnvelopeStore({
    cwd,
    name: "clean-store",
    now: () => FIXED_NOW_MS,
    reportDropped: (input) => drops.push(input),
  });

  assert.deepEqual(drops, []);
});

test("the scan boundary excludes a previous attempt's envelope", () => {
  const dir = makeTempDir("harness-result-offset-");
  const capturePath = path.join(dir, "claude-output.jsonl");
  const previousAttempt = `${JSON.stringify({ type: "result", total_cost_usd: 9.99 })}\n`;
  fs.writeFileSync(capturePath, previousAttempt, "utf-8");
  const fromByteOffset = Buffer.byteLength(previousAttempt, "utf-8");
  fs.appendFileSync(
    capturePath,
    `${JSON.stringify({ type: "turn.completed" })}\n`,
    "utf-8"
  );
  const store = makeStore();

  const outcome = retainHarnessResultEnvelope(dir, "loop-current", {
    store,
    fromByteOffset,
  });

  assert.equal(outcome.status, HarnessResultRetentionStatus.NoEnvelope);
  assert.equal(store.getByLoopId("loop-current"), null);
});

test("the scan boundary still admits the current attempt's own envelope", () => {
  const dir = makeTempDir("harness-result-offset-live-");
  const capturePath = path.join(dir, "claude-output.jsonl");
  const previousAttempt = `${JSON.stringify({ type: "result", total_cost_usd: 9.99 })}\n`;
  fs.writeFileSync(capturePath, previousAttempt, "utf-8");
  const fromByteOffset = Buffer.byteLength(previousAttempt, "utf-8");
  const current = JSON.stringify({ type: "result", total_cost_usd: 0.25 });
  fs.appendFileSync(capturePath, `${current}\n`, "utf-8");
  const store = makeStore();

  const outcome = retainHarnessResultEnvelope(dir, "loop-current", {
    store,
    fromByteOffset,
  });

  assert.equal(outcome.status, HarnessResultRetentionStatus.Retained);
  assert.equal(store.getByLoopId("loop-current")?.rawEnvelope, current);
});

test("an offset past the end of a truncated capture falls back to the whole file", () => {
  const rawEnvelope = JSON.stringify({ type: "result", total_cost_usd: 0.5 });
  const dir = makeCapture([rawEnvelope]);
  const store = makeStore();

  const outcome = retainHarnessResultEnvelope(dir, "loop-truncated", {
    store,
    fromByteOffset: 10_000_000,
  });

  assert.equal(outcome.status, HarnessResultRetentionStatus.Retained);
  assert.equal(store.getByLoopId("loop-truncated")?.rawEnvelope, rawEnvelope);
});

test("a same-millisecond arrival at capacity is never the one evicted", () => {
  nodeTestTimers.enable(["Date"], { now: FIXED_NOW_MS });
  const store = makeStore({ maxEntries: 1 });
  const dir = makeCapture([JSON.stringify({ type: "result" })]);

  retainHarnessResultEnvelope(dir, "loop-aaa", { store });
  const outcome = retainHarnessResultEnvelope(dir, "loop-zzz", { store });

  assert.equal(outcome.status, HarnessResultRetentionStatus.Retained);
  assert.ok(
    store.getByLoopId("loop-zzz"),
    "a caller told `retained` must be able to read the envelope back"
  );
  assert.equal(outcome.retainedEntries, store.list().length);
});

test("the byte budget also never skips a same-millisecond arrival", () => {
  nodeTestTimers.enable(["Date"], { now: FIXED_NOW_MS });
  const rawEnvelope = JSON.stringify({
    type: "result",
    result: "x".repeat(2000),
  });
  const dir = makeCapture([rawEnvelope]);
  const store = makeStore({ maxTotalBytes: rawEnvelope.length + 10 });

  retainHarnessResultEnvelope(dir, "loop-aaa", { store });
  const outcome = retainHarnessResultEnvelope(dir, "loop-zzz", { store });

  assert.equal(outcome.status, HarnessResultRetentionStatus.Retained);
  assert.equal(store.getByLoopId("loop-zzz")?.rawEnvelope, rawEnvelope);
});

test("an arrival already past the retention window is expired, not restored", () => {
  nodeTestTimers.enable(["Date"], { now: FIXED_NOW_MS });
  const store = makeStore({ retentionDays: 90 });

  store.retain({
    loopId: "loop-ancient",
    retainedAtMs: FIXED_NOW_MS - 91 * MS_PER_DAY,
    rawEnvelope: JSON.stringify({ type: "result" }),
  });

  assert.equal(store.getByLoopId("loop-ancient"), null);
  assert.equal(store.list().length, 0);
});

test("pruneExpired drops envelopes past the window with no new retention", () => {
  nodeTestTimers.enable(["Date"], { now: FIXED_NOW_MS });
  const store = makeStore({ retentionDays: 90 });
  const dir = makeCapture([JSON.stringify({ type: "result" })]);
  retainHarnessResultEnvelope(dir, "loop-old", { store });
  assert.equal(store.list().length, 1, "precondition: retained");

  nodeTestTimers.tick(91 * MS_PER_DAY);

  assert.equal(store.pruneExpired(), 1);
  assert.equal(store.list().length, 0);
  assert.equal(store.pruneExpired(), 0, "a second sweep has nothing to drop");
});
