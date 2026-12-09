import assert from "node:assert/strict";
import { appendFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "vitest";
import { createCatchupCache } from "../src/main/collectors/engine/catchup-cache.js";
import {
  collectPendingSources,
  recordSourceTimeout,
  willSourceBeRescanned,
} from "../src/main/collectors/engine/collector-pending-sources.js";
import {
  createParseQuarantine,
  IMPORT_QUARANTINE_COOLDOWN_MS,
  type ParseQuarantine,
  type QuarantineFingerprint,
} from "../src/main/collectors/engine/parse-quarantine.js";
import type { HarnessCollector } from "../src/main/collectors/types.js";
import { SourceTimeoutStage } from "../src/shared/ingest-quarantine-contract.js";
import { createTempDirManager } from "./helpers/temp-dir.js";

function makeBatchCollector(sources: string[]): HarnessCollector {
  return {
    key: "opencode",
    cacheName: "opencode",
    batch: true,
    allowUnscopedSourceAdmission: true,
    watchRoots: () => [],
    watchMatch: () => true,
    listSources: () => sources,
    parse: async () => [],
  } as unknown as HarnessCollector;
}

function makeSpyQuarantine(entryPaths: Set<string>): {
  quarantine: ParseQuarantine;
  hasEntryCalls: string[];
  isQuarantinedCalls: string[];
} {
  const hasEntryCalls: string[] = [];
  const isQuarantinedCalls: string[] = [];
  const quarantine: ParseQuarantine = {
    hasEntry(source: string): boolean {
      hasEntryCalls.push(source);
      return entryPaths.has(source);
    },
    isQuarantined(
      source: string,
      _fingerprint?: QuarantineFingerprint
    ): boolean {
      isQuarantinedCalls.push(source);
      return entryPaths.has(source);
    },
    recordFailure: () => false,
    clear: () => {},
    quarantinedCount: () => 0,
    quarantinedCountsByStage: () => ({ import: 0, parse: 0 }),
    flush: () => {},
    pruneTo: () => {},
    persisted: false,
  };
  return { quarantine, hasEntryCalls, isQuarantinedCalls };
}

test("ISS-4444: collectPendingSources only consults isQuarantined for sources with an entry", async () => {
  const tracked = "/tmp/poison.jsonl";
  const clean1 = "/tmp/healthy-1.jsonl";
  const clean2 = "/tmp/healthy-2.jsonl";
  const collector = makeBatchCollector([clean1, tracked, clean2]);
  const { quarantine, hasEntryCalls, isQuarantinedCalls } = makeSpyQuarantine(
    new Set([tracked])
  );

  const pending = await collectPendingSources(
    collector,
    undefined,
    [clean1, tracked, clean2],
    undefined,
    undefined,
    quarantine
  );

  assert.deepEqual(hasEntryCalls, [clean1, tracked, clean2]);
  assert.deepEqual(isQuarantinedCalls, [tracked]);
  assert.deepEqual(
    pending.map((p) => p.source).sort(),
    [clean1, clean2].sort()
  );
});

test("ISS-4444: with no tracked entries, collectPendingSources never calls isQuarantined", async () => {
  const sources = ["/tmp/a.jsonl", "/tmp/b.jsonl", "/tmp/c.jsonl"];
  const collector = makeBatchCollector(sources);
  const { quarantine, isQuarantinedCalls } = makeSpyQuarantine(new Set());

  const pending = await collectPendingSources(
    collector,
    undefined,
    sources,
    undefined,
    undefined,
    quarantine
  );

  assert.equal(
    isQuarantinedCalls.length,
    0,
    "no source has an entry, so no freshness stat/isQuarantined is paid"
  );
  assert.deepEqual(pending.map((p) => p.source).sort(), [...sources].sort());
});

function makeFileCollector(): HarnessCollector {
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

test("ISS-5028: recordSourceTimeout reports the attempt that made the timeout terminal", () => {
  const source = "/tmp/wedged.jsonl";
  let failures = 0;
  const quarantine: ParseQuarantine = {
    hasEntry: () => failures > 0,
    isQuarantined: () => failures >= 2,
    recordFailure: () => {
      failures += 1;
      return failures >= 2;
    },
    clear: () => {},
    quarantinedCount: () => 0,
    quarantinedCountsByStage: () => ({ import: 0, parse: 0 }),
    flush: () => {},
    pruneTo: () => {},
    persisted: false,
  };
  const logged: string[] = [];
  const log = (message: string) => logged.push(message);

  assert.equal(
    recordSourceTimeout(
      SourceTimeoutStage.Parse,
      quarantine,
      "claude",
      source,
      null,
      log
    ),
    false
  );
  assert.equal(logged.length, 0);
  assert.equal(
    recordSourceTimeout(
      SourceTimeoutStage.Parse,
      quarantine,
      "claude",
      source,
      null,
      log
    ),
    true
  );
  assert.equal(logged.length, 1, JSON.stringify(logged));

  assert.equal(
    recordSourceTimeout(
      SourceTimeoutStage.Parse,
      undefined,
      "claude",
      source,
      null,
      log
    ),
    false
  );
});

test("ISS-5028: willSourceBeRescanned answers the orphan readmission, including what this pass just wrote", () => {
  const collector = makeFileCollector();
  const source = "/tmp/transcript.jsonl";
  const sessionId = `session:${source}`;
  const none = new Set<string>();

  assert.equal(
    willSourceBeRescanned(collector, source, undefined, none),
    false
  );
  assert.equal(
    willSourceBeRescanned(collector, source, new Set([sessionId]), none),
    false
  );
  assert.equal(willSourceBeRescanned(collector, source, none, none), true);
  assert.equal(
    willSourceBeRescanned(collector, source, none, none, true),
    false
  );
  assert.equal(
    willSourceBeRescanned(collector, source, none, new Set([sessionId])),
    false
  );
  assert.equal(
    willSourceBeRescanned(makeBatchCollector([source]), source, none, none),
    false
  );
});

test("ISS-6115: an import-stage quarantine expires into a probe; a parse-stage one does not", () => {
  const source = "/tmp/iss-6115-cooldown.jsonl";
  const stat = { mtimeMs: 1000, size: 10 };
  const logs: string[] = [];
  const log = (message: string): void => {
    logs.push(message);
  };
  let clockMs = 1_000_000;
  const build = (): ParseQuarantine =>
    createParseQuarantine({ maxAttempts: 2, now: () => clockMs });

  const importStore = build();
  recordSourceTimeout(
    SourceTimeoutStage.Import,
    importStore,
    "codex",
    source,
    stat,
    log
  );
  assert.equal(
    recordSourceTimeout(
      SourceTimeoutStage.Import,
      importStore,
      "codex",
      source,
      stat,
      log
    ),
    true,
    "the second import stall crosses the budget"
  );
  assert.equal(
    importStore.isQuarantined(source, stat),
    true,
    "still quarantined inside the cooldown"
  );
  clockMs += IMPORT_QUARANTINE_COOLDOWN_MS;
  assert.equal(
    importStore.isQuarantined(source, stat),
    false,
    "a recovered sink re-admits the UNCHANGED transcript once the cooldown elapses"
  );
  assert.equal(
    recordSourceTimeout(
      SourceTimeoutStage.Import,
      importStore,
      "codex",
      source,
      stat,
      log
    ),
    true,
    "the probe re-quarantines on ONE further stall"
  );

  const parseStore = build();
  recordSourceTimeout(
    SourceTimeoutStage.Parse,
    parseStore,
    "codex",
    source,
    stat,
    log
  );
  recordSourceTimeout(
    SourceTimeoutStage.Parse,
    parseStore,
    "codex",
    source,
    stat,
    log
  );
  clockMs += IMPORT_QUARANTINE_COOLDOWN_MS * 10;
  assert.equal(
    parseStore.isQuarantined(source, stat),
    true,
    "a parse-stage quarantine never expires on a clock"
  );
  assert.equal(
    parseStore.isQuarantined(source, { mtimeMs: 2000, size: 20 }),
    false,
    "a parse-stage quarantine still exits on a transcript change"
  );
});

test("ISS-6115: the stage is sticky to parse, so an import stall cannot put a parse wedge on a cooldown", () => {
  const source = "/tmp/iss-6115-sticky.jsonl";
  const stat = { mtimeMs: 1000, size: 10 };
  const log = (): void => {};
  let clockMs = 1_000_000;
  const store = createParseQuarantine({ maxAttempts: 2, now: () => clockMs });

  recordSourceTimeout(
    SourceTimeoutStage.Parse,
    store,
    "codex",
    source,
    stat,
    log
  );
  recordSourceTimeout(
    SourceTimeoutStage.Import,
    store,
    "codex",
    source,
    stat,
    log
  );
  assert.equal(store.isQuarantined(source, stat), true, "it quarantined");

  clockMs += IMPORT_QUARANTINE_COOLDOWN_MS * 10;
  assert.equal(
    store.isQuarantined(source, stat),
    true,
    "the parse claim survives the import cooldown"
  );
});

test("ISS-7306: a folded burst child is not orphan-readmitted, and only that", async () => {
  const dir = makeTempDir();
  const parent = path.join(dir, "rollout-parent.jsonl");
  const child = path.join(dir, "rollout-child.jsonl");
  const orphan = path.join(dir, "rollout-orphan.jsonl");
  for (const file of [parent, child, orphan]) {
    writeFileSync(file, "{}\n", "utf8");
  }
  const collector = makeBurstCollector(new Set([child]));
  const cache = createCatchupCache();
  const none = new Set<string>();

  for (const file of [parent, child, orphan]) {
    cache.markSeen(file);
  }

  const pending = await collectPendingSources(
    collector,
    cache,
    [parent, child, orphan],
    none
  );
  assert.deepEqual(
    pending.map((entry) => entry.source).sort(),
    [orphan, parent].sort(),
    "the scan readmits the orphans and skips the folded child as burst"
  );

  assert.equal(
    willSourceBeRescanned(collector, child, none, none),
    false,
    "a folded burst child is durably finished: the scan will not list it again"
  );
  assert.equal(
    willSourceBeRescanned(collector, orphan, none, none),
    true,
    "a non-burst source with no row is still readmitted by the orphan self-heal"
  );

  appendFileSync(child, "{}\n", "utf8");
  const afterChange = await collectPendingSources(
    collector,
    cache,
    [parent, child, orphan],
    none
  );
  assert.ok(
    afterChange.some((entry) => entry.source === child),
    "a burst child whose bytes changed is pending again, burst or not"
  );
});

function makeBurstCollector(
  burstSources: ReadonlySet<string>
): HarnessCollector {
  return {
    key: "codex",
    cacheName: "codex",
    allowUnscopedSourceAdmission: true,
    watchRoots: () => [],
    watchMatch: () => true,
    listSources: () => [...burstSources],
    parse: async () => [],
    sessionIdForSource: (source: string) => `session:${source}`,
    isBurstArtifactSource: (source: string) => burstSources.has(source),
  } as unknown as HarnessCollector;
}

const { makeTempDir } = createTempDirManager("iss7306-");

test("ISS-12036: a source marked as parsing to no session is not readmitted by the orphan self-heal", async () => {
  const dir = makeTempDir("iss12036-no-session-");
  const source = path.join(dir, "transcript.jsonl");
  writeFileSync(source, "{}\n");
  const collector = makeFileCollector();
  const cache = createCatchupCache();
  const noRows = new Set<string>();

  cache.markSeenWith(source, statSync(source));
  assert.deepEqual(
    (await collectPendingSources(collector, cache, [source], noRows)).map(
      (pending) => pending.source
    ),
    [source],
    "an orphaned, marked-seen source is readmitted — the self-heal this rule narrows"
  );

  cache.markSeenWith(source, statSync(source), null, {
    yieldedNoSession: true,
  });
  assert.deepEqual(
    await collectPendingSources(collector, cache, [source], noRows),
    [],
    "once the pass records that it parsed to no session, the scan leaves it alone"
  );

  appendFileSync(source, '{"later":true}\n');
  assert.deepEqual(
    (await collectPendingSources(collector, cache, [source], noRows)).map(
      (pending) => pending.source
    ),
    [source],
    "a changed transcript is offered again"
  );
});
