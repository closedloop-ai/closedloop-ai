import assert from "node:assert/strict";
import path from "node:path";
import { afterEach, test } from "vitest";
import { applyParseSideReport } from "../src/main/collectors/engine/collector-manager-pass-resources.js";
import {
  parseHistoricalSource,
  resetWorkerCollectorsForTesting,
} from "../src/main/collectors/engine/historical-parse-source.js";
import {
  createHistoricalParseWorkerParsedResponse,
  historicalParseWorkerResponseSchema,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import { createOpencodeCollector } from "../src/main/collectors/opencode/opencode-collector.js";
import type { OpencodeWithheldSubagentReport } from "../src/main/collectors/opencode/opencode-withheld-subagents.js";
import { Harness } from "../src/main/collectors/types.js";
import {
  cleanupTempDirs,
  makeTempDir,
} from "./normalized-session-test-utils.js";
import {
  UNPARSEABLE_TOKENS,
  writeOpencodeDb,
} from "./opencode-store-fixture.js";

afterEach(cleanupTempDirs);

const CHILD_TOKENS = 321;

function writeWithholdingStore(dir: string): string {
  return writeOpencodeDb(dir, [
    { id: "ses_root", tokensInput: UNPARSEABLE_TOKENS },
    { id: "ses_child", parentId: "ses_root", tokensInput: CHILD_TOKENS },
  ]);
}

async function reportFromStore(
  dir: string,
  dbPath: string
): Promise<OpencodeWithheldSubagentReport> {
  const reports: OpencodeWithheldSubagentReport[] = [];
  const collector = createOpencodeCollector({
    dataDir: dir,
    recordWithheld: (report) => {
      reports.push(report);
    },
  });
  await collector.parse(dbPath);
  const [report] = reports;
  if (!report) {
    throw new Error("fixture precondition: the store must report a withhold");
  }
  return report;
}

test("ISS-5266: the worker-side parse CARRIES the withheld report instead of dropping it", async () => {
  const dir = makeTempDir("opencode-worker-carry-");
  const dbPath = writeWithholdingStore(dir);
  const priorDataDir = process.env.OPENCODE_DATA_DIR;
  process.env.OPENCODE_DATA_DIR = dir;
  resetWorkerCollectorsForTesting();
  try {
    const parsed = await parseHistoricalSource(Harness.OpenCode, dbPath);

    const report = parsed.withheldOpencodeSubagents;
    assert.ok(
      report,
      "the out-of-process parse must return the report as DATA — a sink cannot reach the store from the worker"
    );
    assert.equal(report.sourcePath, dbPath);
    assert.equal(report.roots.length, 1, "one record per withheld root");
    assert.equal(report.roots[0]?.rootRawId, "ses_root");
    assert.equal(
      report.roots[0]?.withheldTokens,
      CHILD_TOKENS,
      "the size of the under-count survives the trip, so it can be quoted exactly"
    );
  } finally {
    if (priorDataDir === undefined) {
      Reflect.deleteProperty(process.env, "OPENCODE_DATA_DIR");
    } else {
      process.env.OPENCODE_DATA_DIR = priorDataDir;
    }
    resetWorkerCollectorsForTesting();
  }
});

test("ISS-5266: a non-OpenCode worker parse OMITS the side-report field", () => {
  const response = createHistoricalParseWorkerParsedResponse("req-1", []);
  assert.equal(response.type, "parsed");
  assert.ok(
    !("withheldOpencodeSubagents" in response),
    "the key must be absent, not present-and-null"
  );
});

test("ISS-5266 (FEA-3701): the report survives the worker response schema round trip", async () => {
  const dir = makeTempDir("opencode-worker-roundtrip-");
  const dbPath = writeWithholdingStore(dir);
  const report = await reportFromStore(dir, dbPath);

  const response = createHistoricalParseWorkerParsedResponse(
    "req-round-trip",
    [],
    report
  );
  const parsed = historicalParseWorkerResponseSchema.safeParse(
    JSON.parse(JSON.stringify(response))
  );

  assert.equal(
    parsed.success,
    true,
    `the envelope carrying a report must validate: ${parsed.success ? "" : JSON.stringify(parsed.error?.issues)}`
  );
  assert.ok(parsed.success && parsed.data.type === "parsed");
  const carried =
    parsed.success && parsed.data.type === "parsed"
      ? parsed.data.withheldOpencodeSubagents
      : undefined;
  assert.ok(
    carried,
    "an unmodelled key is STRIPPED by the plain-object branch, not rejected — which is exactly how this field would go missing in silence"
  );
  assert.deepEqual(
    carried,
    report,
    "every field the record needs must cross the boundary, not just the ones the schema happened to model"
  );
});

test("ISS-5266: the replayed report reaches the store and CLEARS the seal refusal", async () => {
  const dir = makeTempDir("opencode-replay-ok-");
  const dbPath = writeWithholdingStore(dir);
  const report = await reportFromStore(dir, dbPath);

  const recorded: OpencodeWithheldSubagentReport[] = [];
  const collector = createOpencodeCollector({
    dataDir: dir,
    fingerprintPath: path.join(dir, "fingerprint.txt"),
    recordWithheld: (incoming) => {
      recorded.push(incoming);
    },
  });

  await applyParseSideReport(collector, {
    sessions: [],
    withheldOpencodeSubagents: report,
  });

  assert.deepEqual(
    recorded,
    [report],
    "the report must be recorded by the instance that owns the fingerprint"
  );
  assert.equal(
    collector.markSourceImported?.(dbPath),
    true,
    "a landed record seals normally"
  );
});

test("ISS-5266: a FAILED replayed record REFUSES the seal, so the store is re-read", async () => {
  const dir = makeTempDir("opencode-replay-fail-");
  const dbPath = writeWithholdingStore(dir);
  const report = await reportFromStore(dir, dbPath);

  const collector = createOpencodeCollector({
    dataDir: dir,
    fingerprintPath: path.join(dir, "fingerprint.txt"),
    recordWithheld: () => Promise.reject(new Error("store write failed")),
  });

  await applyParseSideReport(collector, {
    sessions: [],
    withheldOpencodeSubagents: report,
  });

  assert.equal(
    collector.markSourceImported?.(dbPath),
    false,
    "sealing over a record that never landed would freeze the false zero forever — unchanged bytes are never re-read"
  );
});

test("ISS-5854: a BUDGET-TRUNCATED load refuses the seal, so the dropped tail is re-read", async () => {
  const dir = makeTempDir("opencode-budget-truncated-");
  const dbPath = writeWithholdingStore(dir);

  const collector = createOpencodeCollector({
    dataDir: dir,
    fingerprintPath: path.join(dir, "fingerprint.txt"),
    recordWithheld: () => Promise.resolve(),
  });

  await applyParseSideReport(collector, {
    sessions: [],
    droppedSessions: 7,
  });

  assert.equal(
    collector.markSourceImported?.(dbPath),
    false,
    "sealing over a short load freezes the dropped sessions out until the store's bytes move for an unrelated reason"
  );
});

test("ISS-5854: a COMPLETE load clears the truncation latch and seals normally", async () => {
  const dir = makeTempDir("opencode-budget-complete-");
  const dbPath = writeWithholdingStore(dir);

  const collector = createOpencodeCollector({
    dataDir: dir,
    fingerprintPath: path.join(dir, "fingerprint.txt"),
    recordWithheld: () => Promise.resolve(),
  });

  await applyParseSideReport(collector, { sessions: [], droppedSessions: 7 });
  assert.equal(collector.markSourceImported?.(dbPath), false);

  await applyParseSideReport(collector, { sessions: [] });

  assert.equal(
    collector.markSourceImported?.(dbPath),
    true,
    "a complete load must be able to seal, or the source re-parses forever"
  );
});

test("ISS-5266: an UPGRADED install with no recorded scan re-reads its unchanged store once", async () => {
  const dir = makeTempDir("opencode-upgrade-rescan-");
  const dbPath = writeWithholdingStore(dir);
  const fingerprintPath = path.join(dir, "fingerprint.txt");

  const priorRelease = createOpencodeCollector({
    dataDir: dir,
    fingerprintPath,
  });
  await priorRelease.parse(dbPath);
  assert.equal(priorRelease.markSourceImported?.(dbPath), true);

  const alreadyScanned = createOpencodeCollector({
    dataDir: dir,
    fingerprintPath,
    hasRecordedWithheldScan: () => true,
  });
  assert.deepEqual(
    alreadyScanned.listSources(),
    [],
    "a store with a recorded verdict stays suppressed by its fingerprint"
  );

  const upgraded = createOpencodeCollector({
    dataDir: dir,
    fingerprintPath,
    hasRecordedWithheldScan: () => false,
  });
  assert.deepEqual(
    upgraded.listSources(),
    [dbPath],
    "an install upgrading from a release that wrote no verdict must re-read, or its table stays empty forever"
  );
});

test("ISS-5266: the upgrade rescan CONVERGES once its verdict is recorded", async () => {
  const dir = makeTempDir("opencode-upgrade-converge-");
  const dbPath = writeWithholdingStore(dir);
  const fingerprintPath = path.join(dir, "fingerprint.txt");

  const priorRelease = createOpencodeCollector({
    dataDir: dir,
    fingerprintPath,
  });
  await priorRelease.parse(dbPath);
  priorRelease.markSourceImported?.(dbPath);

  let scanRecorded = false;
  const reconciling = createOpencodeCollector({
    dataDir: dir,
    fingerprintPath,
    hasRecordedWithheldScan: () => scanRecorded,
    recordWithheld: () => {
      scanRecorded = true;
    },
  });
  const sources = reconciling.listSources();
  assert.deepEqual(
    sources,
    [dbPath],
    "the reconciliation pass reads the store"
  );
  await reconciling.parse(dbPath);
  assert.equal(
    reconciling.markSourceImported?.(dbPath),
    true,
    "the verdict landed, so the fingerprint may seal"
  );
  assert.equal(scanRecorded, true);

  const nextLaunch = createOpencodeCollector({
    dataDir: dir,
    fingerprintPath,
    hasRecordedWithheldScan: () => scanRecorded,
  });
  assert.deepEqual(
    nextLaunch.listSources(),
    [],
    "the rescan must converge after one pass, never repeat every launch"
  );
});
