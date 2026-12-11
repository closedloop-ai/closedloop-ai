import assert from "node:assert/strict";
import {
  appendFileSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "vitest";
import { createOpencodeCollector } from "../src/main/collectors/opencode/opencode-collector.js";
import { loadOpencodeSessionsFromDb } from "../src/main/collectors/opencode/opencode-parser.js";
import { writeOpencodeDb } from "./opencode-store-fixture.js";

const DURABLE_PROBE_REPORT = /summary-column probe failed durably/;
const BOTH_DATA_DIR_OVERRIDES = /pass dataDir or dataDirs, never both/;
const ONE_FINGERPRINT_FILE = /cannot describe multiple data dirs/;

test("first-party OpenCode collector does not persist changed fingerprint after stale parse", () => {
  const dir = mkdtempSync(join(tmpdir(), "opencode-fingerprint-drift-"));
  const previousOpenCodeDir = process.env.OPENCODE_DATA_DIR;
  try {
    process.env.OPENCODE_DATA_DIR = dir;
    const dbPath = join(dir, "opencode.db");
    const fingerprintPath = join(dir, "state", "opencode-fingerprint");
    writeFileSync(dbPath, "original");
    const collector = createOpencodeCollector({ fingerprintPath });
    assert.deepEqual(collector.listSources(), [dbPath]);
    const staleSnapshot = {
      fingerprint: collector.sourceFingerprint?.(dbPath) ?? null,
    };

    appendFileSync(dbPath, "changed");
    assert.equal(
      collector.markSourceImported?.(dbPath, staleSnapshot),
      false,
      "a snapshot that moved under the pass reports an uncommitted import"
    );

    assert.deepEqual(collector.listSources(), [dbPath]);
    assert.equal(
      collector.markSourceImported?.(dbPath, {
        fingerprint: collector.sourceFingerprint?.(dbPath) ?? null,
      }),
      true,
      "a current snapshot reports a committed import"
    );
    assert.deepEqual(collector.listSources(), []);
  } finally {
    if (previousOpenCodeDir === undefined) {
      Reflect.deleteProperty(process.env, "OPENCODE_DATA_DIR");
    } else {
      process.env.OPENCODE_DATA_DIR = previousOpenCodeDir;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-5161: an unreadable store is refused and reported, and never advances the fingerprint", async () => {
  const dir = mkdtempSync(join(tmpdir(), "opencode-unreadable-store-"));
  const previousOpenCodeDir = process.env.OPENCODE_DATA_DIR;
  try {
    process.env.OPENCODE_DATA_DIR = dir;
    const dbPath = join(dir, "opencode.db");
    const fingerprintPath = join(dir, "state", "opencode-fingerprint");
    writeFileSync(dbPath, "this is not a sqlite database");
    const lines: string[] = [];
    const collector = createOpencodeCollector({
      fingerprintPath,
      log: (message) => lines.push(message),
    });

    assert.deepEqual(collector.listSources(), [dbPath]);
    await assert.rejects(
      () => collector.parse(dbPath),
      "an unreadable store must refuse the parse, not resolve to an empty corpus"
    );
    assert.equal(
      lines.filter((line) =>
        line.startsWith("collector opencode import failed:")
      ).length,
      1,
      `the refusal must reach the monitored channel: ${JSON.stringify(lines)}`
    );
    assert.deepEqual(
      collector.listSources(),
      [dbPath],
      "a refused parse must leave the store pending"
    );
  } finally {
    if (previousOpenCodeDir === undefined) {
      Reflect.deleteProperty(process.env, "OPENCODE_DATA_DIR");
    } else {
      process.env.OPENCODE_DATA_DIR = previousOpenCodeDir;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-5161/ISS-5238: a session-schema PRAGMA that FAILS is reported, never passed off as a legacy schema", () => {
  const dir = mkdtempSync(join(tmpdir(), "opencode-pragma-unreadable-"));
  try {
    const dbPath = join(dir, "opencode.db");
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE VIEW session AS SELECT * FROM missing_table;");
    db.close();

    const lines: string[] = [];
    assert.throws(
      () => loadOpencodeSessionsFromDb(dbPath, { log: (m) => lines.push(m) }),
      "a session store whose schema cannot be read must refuse the load, so the fingerprint is not advanced over it"
    );
    assert.equal(
      lines.filter((line) => DURABLE_PROBE_REPORT.test(line)).length,
      1,
      `the failed probe must announce its legacy fallback on the monitored channel rather than reading as a legacy schema: ${JSON.stringify(lines)}`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-5302: a FRESH collector drops an unchanged store on its first listSources, off the persisted fingerprint alone", async () => {
  const dir = mkdtempSync(join(tmpdir(), "opencode-fingerprint-coldstart-"));
  try {
    const dbPath = writeOpencodeDb(dir, [{ id: "ses_1" }]);
    const fingerprintPath = join(dir, "state", "opencode-fingerprint");

    const first = createOpencodeCollector({ dataDir: dir, fingerprintPath });
    assert.deepEqual(first.listSources(), [dbPath]);
    assert.equal((await first.parse(dbPath)).length, 1);
    assert.equal(
      first.markSourceImported?.(dbPath, {
        fingerprint: first.sourceFingerprint?.(dbPath) ?? null,
      }),
      true
    );

    const relaunched = createOpencodeCollector({
      dataDir: dir,
      fingerprintPath,
    });
    assert.deepEqual(
      relaunched.listSources(),
      [],
      "an unchanged store must not be re-offered to a fresh process"
    );

    const moved = new Date(1_710_000_600_000);
    utimesSync(dbPath, moved, moved);
    assert.deepEqual(relaunched.listSources(), [dbPath]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-8561: one collector over SEVERAL stores keeps a separate fingerprint per store", async () => {
  const dirA = mkdtempSync(join(tmpdir(), "opencode-multistore-a-"));
  const dirB = mkdtempSync(join(tmpdir(), "opencode-multistore-b-"));
  try {
    const dbA = writeOpencodeDb(dirA, [{ id: "ses_a" }]);
    const dbB = writeOpencodeDb(dirB, [{ id: "ses_b" }]);
    const collector = createOpencodeCollector({ dataDirs: [dirA, dirB] });

    assert.deepEqual(
      collector.listSources(),
      [dbA, dbB],
      "both staged stores are offered"
    );
    assert.equal((await collector.parse(dbA)).length, 1);
    assert.equal(
      collector.markSourceImported?.(dbA, {
        fingerprint: collector.sourceFingerprint?.(dbA) ?? null,
      }),
      true
    );
    assert.deepEqual(
      collector.listSources(),
      [dbB],
      "the sealed store drops out; the other is still pending"
    );

    assert.equal((await collector.parse(dbB)).length, 1);
    assert.equal(
      collector.markSourceImported?.(dbB, {
        fingerprint: collector.sourceFingerprint?.(dbB) ?? null,
      }),
      true
    );
    assert.deepEqual(
      collector.listSources(),
      [],
      "with both stores sealed the collector offers nothing"
    );

    const moved = new Date(1_710_000_600_000);
    utimesSync(dbA, moved, moved);
    assert.deepEqual(collector.listSources(), [dbA]);
  } finally {
    rmSync(dirA, { recursive: true, force: true });
    rmSync(dirB, { recursive: true, force: true });
  }
});

test("ISS-8561: a side-report naming no store refuses every seal until an attributable one arrives", async () => {
  const dirA = mkdtempSync(join(tmpdir(), "opencode-unattributed-a-"));
  const dirB = mkdtempSync(join(tmpdir(), "opencode-unattributed-b-"));
  try {
    const dbA = writeOpencodeDb(dirA, [{ id: "ses_a" }]);
    const dbB = writeOpencodeDb(dirB, [{ id: "ses_b" }]);
    const collector = createOpencodeCollector({ dataDirs: [dirA, dirB] });

    assert.deepEqual(collector.listSources(), [dbA, dbB]);
    assert.equal((await collector.parse(dbA)).length, 1);

    await collector.applyParseSideReport?.({});
    assert.equal(
      collector.markSourceImported?.(dbA, {
        fingerprint: collector.sourceFingerprint?.(dbA) ?? null,
      }),
      false,
      "an unattributable report refuses store A's seal"
    );
    assert.equal(
      collector.markSourceImported?.(dbB, {
        fingerprint: collector.sourceFingerprint?.(dbB) ?? null,
      }),
      false,
      "and store B's"
    );

    await collector.applyParseSideReport?.({ sourcePath: dbA });
    assert.equal(
      collector.markSourceImported?.(dbA, {
        fingerprint: collector.sourceFingerprint?.(dbA) ?? null,
      }),
      true
    );
    assert.deepEqual(collector.listSources(), [dbB]);
  } finally {
    rmSync(dirA, { recursive: true, force: true });
    rmSync(dirB, { recursive: true, force: true });
  }
});

test("ISS-8561: the two data-dir overrides are refused together, and several stores refuse one fingerprint file", () => {
  const dir = mkdtempSync(join(tmpdir(), "opencode-override-conflict-"));
  try {
    assert.throws(
      () => createOpencodeCollector({ dataDir: dir, dataDirs: [dir] }),
      BOTH_DATA_DIR_OVERRIDES,
      "two overrides would disagree about which stores exist, and the loser's sessions would silently never import"
    );
    assert.throws(
      () =>
        createOpencodeCollector({
          dataDirs: [dir, join(dir, "second")],
          fingerprintPath: join(dir, "state", "fp"),
        }),
      ONE_FINGERPRINT_FILE,
      "one persisted high-water mark cannot describe several stores"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
