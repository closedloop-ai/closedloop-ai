import assert from "node:assert/strict";
import { test } from "vitest";
import {
  createParseQuarantine,
  DEFAULT_PARSE_QUARANTINE_MAX_ATTEMPTS,
} from "../src/main/collectors/engine/parse-quarantine.js";
import { createMemoryIngestStore } from "./ingest-store-test-utils.js";

const QUARANTINE_PERSIST_VERSION = 1;

test("ISS-4444: a source is quarantined only after reaching maxAttempts", () => {
  const q = createParseQuarantine({ maxAttempts: 3 });
  const source = "/tmp/poison.jsonl";

  assert.equal(q.isQuarantined(source), false);
  assert.equal(q.recordFailure(source), false);
  assert.equal(q.isQuarantined(source), false);
  assert.equal(q.recordFailure(source), false);
  assert.equal(q.isQuarantined(source), false);
  assert.equal(q.recordFailure(source), true);
  assert.equal(q.isQuarantined(source), true);
  assert.equal(q.quarantinedCount(), 1);
});

test("ISS-4444: a clean parse clears accrued attempts so a transient spin does not accrete", () => {
  const q = createParseQuarantine({ maxAttempts: 2 });
  const source = "/tmp/flaky.jsonl";

  q.recordFailure(source);
  q.clear(source);
  assert.equal(q.recordFailure(source), false);
  assert.equal(q.isQuarantined(source), false);
});

test("ISS-4444: quarantine persists across restarts (survives a new store over the same port)", () => {
  const store = createMemoryIngestStore();
  const source = "/tmp/poison.jsonl";
  const first = createParseQuarantine({ store, maxAttempts: 1 });
  assert.equal(first.recordFailure(source), true);
  first.flush();
  assert.equal(
    store.peek()?.version,
    QUARANTINE_PERSIST_VERSION,
    "the snapshot is stamped with the current format version"
  );

  const second = createParseQuarantine({ store, maxAttempts: 1 });
  assert.equal(second.isQuarantined(source), true);
  assert.equal(second.quarantinedCount(), 1);
});

test("ISS-9838: a persisted quarantine at another PERSIST_VERSION is discarded whole", () => {
  const source = "/tmp/poison.jsonl";
  const seedStore = createMemoryIngestStore();
  const seeded = createParseQuarantine({ store: seedStore, maxAttempts: 1 });
  assert.equal(seeded.recordFailure(source), true);
  seeded.flush();
  const persisted = seedStore.peek();
  assert.ok(persisted, "the seed flush persisted a snapshot");

  for (const version of [
    QUARANTINE_PERSIST_VERSION - 1,
    QUARANTINE_PERSIST_VERSION + 1,
  ]) {
    const store = createMemoryIngestStore({
      version,
      entries: persisted.entries,
    });
    const reloaded = createParseQuarantine({ store, maxAttempts: 1 });
    assert.equal(
      reloaded.isQuarantined(source),
      false,
      `a v${version} snapshot must not quarantine anything`
    );
    assert.equal(
      reloaded.quarantinedCount(),
      0,
      `a v${version} snapshot is discarded wholesale`
    );
  }

  const sameVersion = createParseQuarantine({
    store: createMemoryIngestStore(persisted),
    maxAttempts: 1,
  });
  assert.equal(sameVersion.isQuarantined(source), true);
});

test("ISS-4444: pruneTo drops entries for sources that no longer exist", () => {
  const q = createParseQuarantine({ maxAttempts: 1 });
  const gone = "/tmp/deleted.jsonl";
  const kept = "/tmp/kept.jsonl";
  q.recordFailure(gone);
  q.recordFailure(kept);
  assert.equal(q.quarantinedCount(), 2);
  q.pruneTo([kept]);
  assert.equal(q.isQuarantined(gone), false);
  assert.equal(q.isQuarantined(kept), true);
  assert.equal(q.quarantinedCount(), 1);
});

test("ISS-4444: an absent persisted snapshot is ignored (starts empty, non-fatal)", () => {
  const q = createParseQuarantine({
    store: createMemoryIngestStore(null),
    maxAttempts: 1,
  });
  assert.equal(q.quarantinedCount(), 0);
  assert.equal(q.isQuarantined("/tmp/anything.jsonl"), false);
});

test("ISS-4444: a failed flush preserves the previous valid snapshot and stays retryable (davetho review)", async () => {
  const port = createMemoryIngestStore();
  const first = "/tmp/first-poison.jsonl";
  const second = "/tmp/second-poison.jsonl";

  const store = createParseQuarantine({ store: port, maxAttempts: 1 });
  assert.equal(store.recordFailure(first), true);
  store.flush();
  const validSnapshot = port.peek();
  assert.ok(validSnapshot, "the first flush wrote the snapshot");

  port.failWrites(true);
  assert.equal(store.recordFailure(second), true);
  store.flush();

  assert.deepEqual(
    port.peek(),
    validSnapshot,
    "a failed flush must not overwrite the previous valid snapshot"
  );

  await new Promise((resolve) => setImmediate(resolve));

  port.failWrites(false);
  store.flush();
  const reloaded = createParseQuarantine({ store: port, maxAttempts: 1 });
  assert.equal(reloaded.isQuarantined(first), true);
  assert.equal(reloaded.isQuarantined(second), true);
});

test("ISS-4444: a persisted entry with a negative attempts count is rejected (Zod boundary)", () => {
  const source = "/tmp/tampered.jsonl";
  const q = createParseQuarantine({
    store: createMemoryIngestStore({
      version: QUARANTINE_PERSIST_VERSION,
      entries: { [source]: { attempts: -100, quarantined: false } },
    }),
    maxAttempts: 1,
  });
  assert.equal(q.isQuarantined(source), false);
  assert.equal(q.recordFailure(source), true);
  assert.equal(q.quarantinedCount(), 1);
});

test("ISS-4444: a persisted entry with a non-integer attempts count is rejected", () => {
  const source = "/tmp/fractional.jsonl";
  const q = createParseQuarantine({
    store: createMemoryIngestStore({
      version: QUARANTINE_PERSIST_VERSION,
      entries: { [source]: { attempts: 2.5, quarantined: true } },
    }),
    maxAttempts: 3,
  });
  assert.equal(q.isQuarantined(source), false);
  assert.equal(q.quarantinedCount(), 0);
});

test("ISS-4444 (codex P1): a changed fingerprint invalidates the quarantine so a corrected transcript is re-attempted", () => {
  const q = createParseQuarantine({ maxAttempts: 1 });
  const source = "/tmp/poison.jsonl";
  const original = { mtimeMs: 1000, size: 500 };
  assert.equal(q.recordFailure(source, original), true);
  assert.equal(q.isQuarantined(source, original), true);

  const corrected = { mtimeMs: 2000, size: 800 };
  assert.equal(q.isQuarantined(source, corrected), false);
  assert.equal(q.quarantinedCount(), 0, "the stale entry was cleared");
});

test("ISS-4444 (codex P1): a changed fingerprint resets the attempt tally rather than accreting onto the old file", () => {
  const q = createParseQuarantine({ maxAttempts: 2 });
  const source = "/tmp/poison.jsonl";
  const original = { mtimeMs: 1000, size: 500 };
  assert.equal(q.recordFailure(source, original), false);

  const corrected = { mtimeMs: 2000, size: 800 };
  assert.equal(q.recordFailure(source, corrected), false);
  assert.equal(q.isQuarantined(source, corrected), false);
});

test("ISS-4444 (codex P1): a matching fingerprint keeps the source quarantined", () => {
  const q = createParseQuarantine({ maxAttempts: 1 });
  const source = "/tmp/poison.jsonl";
  const fingerprint = { mtimeMs: 1000, size: 500 };
  assert.equal(q.recordFailure(source, fingerprint), true);
  assert.equal(q.isQuarantined(source, fingerprint), true);
});

test("ISS-4444 (codex P1): a null fingerprint (unstattable) keeps the source quarantined", () => {
  const q = createParseQuarantine({ maxAttempts: 1 });
  const source = "/tmp/poison.jsonl";
  assert.equal(q.recordFailure(source, { mtimeMs: 1000, size: 500 }), true);
  assert.equal(q.isQuarantined(source, null), true);
  assert.equal(q.isQuarantined(source), true);
});

test("ISS-4444 (codex P1): a fingerprint round-trips through persistence", () => {
  const store = createMemoryIngestStore();
  const source = "/tmp/poison.jsonl";
  const original = { mtimeMs: 1000, size: 500 };
  const first = createParseQuarantine({ store, maxAttempts: 1 });
  assert.equal(first.recordFailure(source, original), true);
  first.flush();

  const second = createParseQuarantine({ store, maxAttempts: 1 });
  assert.equal(second.isQuarantined(source, original), true);
  assert.equal(
    second.isQuarantined(source, { mtimeMs: 9999, size: 999 }),
    false,
    "a changed fingerprint invalidates a persisted entry too"
  );
});

test("ISS-4444 (codex P1): a legacy persisted entry without a fingerprint stays quarantined", () => {
  const source = "/tmp/poison.jsonl";
  const q = createParseQuarantine({
    store: createMemoryIngestStore({
      version: QUARANTINE_PERSIST_VERSION,
      entries: { [source]: { attempts: 3 } },
    }),
    maxAttempts: 1,
  });
  assert.equal(q.isQuarantined(source, { mtimeMs: 1, size: 1 }), true);
});

test("ISS-4444: the threshold defaults to DEFAULT_PARSE_QUARANTINE_MAX_ATTEMPTS; only the injected option overrides it", () => {
  const withDefault = createParseQuarantine();
  const source = "/tmp/default-threshold.jsonl";
  for (let i = 1; i < DEFAULT_PARSE_QUARANTINE_MAX_ATTEMPTS; i += 1) {
    assert.equal(withDefault.recordFailure(source), false);
  }
  assert.equal(withDefault.recordFailure(source), true);

  const withOverride = createParseQuarantine({ maxAttempts: 1 });
  assert.equal(withOverride.recordFailure("/tmp/one-shot.jsonl"), true);
  const flooredToOne = createParseQuarantine({ maxAttempts: 0 });
  assert.equal(flooredToOne.recordFailure("/tmp/floored.jsonl"), true);
});
