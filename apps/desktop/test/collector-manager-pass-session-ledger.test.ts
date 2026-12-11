import assert from "node:assert/strict";
import { test } from "vitest";
import { createPassSessionLedger } from "../src/main/collectors/engine/collector-manager-pass-session-ledger.js";
import type { HarnessCollector } from "../src/main/collectors/types.js";

const SOURCE = "/tmp/ledger-transcript.jsonl";
const SESSION_ID = `session:${SOURCE}`;

function fileCollector(): HarnessCollector {
  return {
    key: "claude",
    cacheName: "claude",
    allowUnscopedSourceAdmission: true,
    watchRoots: () => [],
    watchMatch: () => true,
    listSources: () => [],
    parse: async () => [],
    sessionIdForSource: (source: string) => `session:${source}`,
  } as unknown as HarnessCollector;
}

test("ISS-12036: a source this pass wrote is durable, even though the pre-flight snapshot predates it", () => {
  const ledger = createPassSessionLedger(fileCollector(), new Set<string>());

  assert.equal(ledger.isSourceDurable(SOURCE), false);
  assert.equal(ledger.isSourceDurable(SOURCE, true), true);

  ledger.noteImported(SESSION_ID);
  assert.equal(
    ledger.isSourceDurable(SOURCE),
    true,
    "the row this pass wrote is absent from the snapshot and must still count"
  );
});

test("ISS-12036: the batch cursor may skip a session the snapshot lacks but this pass wrote", () => {
  const ledger = createPassSessionLedger(fileCollector(), new Set<string>());

  assert.equal(ledger.sinkStillHolds(SESSION_ID), false);
  ledger.noteImported(SESSION_ID);
  assert.equal(ledger.sinkStillHolds(SESSION_ID), true);

  const unknownSink = createPassSessionLedger(fileCollector(), undefined);
  assert.equal(unknownSink.sinkStillHolds("never-seen"), true);
});
