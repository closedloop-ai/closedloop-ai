import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ImportIngestFailure } from "@closedloop-ai/telemetry-contract/app";
import type { NormalizedParseQuality } from "@repo/lib/harness/parse-quality";
import { afterEach, test } from "vitest";
import { createClaudeCollector } from "../src/main/collectors/claude/claude-collector.js";
import { createCodexCollector } from "../src/main/collectors/codex/codex-collector.js";
import {
  createUnreadableParseReporter,
  parseQualityIngestFailures,
  reportUnreadableParseIngestFailures,
} from "../src/main/collectors/engine/collector-ingest-failure.js";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import { parseHistoricalSource as resolveParseInvoker } from "../src/main/collectors/engine/collector-manager-pass-resources.js";
import type { HistoricalParseRunner } from "../src/main/collectors/engine/historical-parse-runner.js";
import {
  type HistoricalParseResult,
  parseHistoricalSource,
  resetWorkerCollectorsForTesting,
} from "../src/main/collectors/engine/historical-parse-source.js";
import {
  createHistoricalParseWorkerParsedResponse,
  HistoricalParseWorkerResponseType,
  historicalParseWorkerResponseSchema,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import {
  Harness,
  type HarnessCollector,
} from "../src/main/collectors/types.js";
import { createMemoryIngestStoreProvider } from "./ingest-store-test-utils.js";
import {
  cleanupTempDirs,
  makeTempDir,
} from "./normalized-session-test-utils.js";

afterEach(async () => {
  resetWorkerCollectorsForTesting();
  await cleanupTempDirs();
});

const CLAUDE_SESSION_ID = "8f4c1c22-1111-4111-8111-111111111111";
const PARENT_ROLLOUT_ID = "a1a1a1a1-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHILD_ROLLOUT_ID = "b2b2b2b2-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const UNREADABLE_ROLLOUT_ID = "c3c3c3c3-cccc-4ccc-8ccc-cccccccccccc";

const ALL_MALFORMED_BODY = '{"type":"user"\nnot json at all\n{"truncated":\n';

function claudeCollectorFor(body: string): {
  collector: HarnessCollector;
  source: string;
} {
  const root = makeTempDir("iss7625-claude-");
  const projectDir = path.join(root, "projects", "workspace-project");
  mkdirSync(projectDir, { recursive: true });
  const source = path.join(projectDir, `${CLAUDE_SESSION_ID}.jsonl`);
  writeFileSync(source, body, "utf8");
  const collector = createClaudeCollector({
    listSources: () => [source],
    watchRoots: () => [root],
    desktopSessionsDir: null,
  });
  return { collector, source };
}

function rolloutMetaLine(id: string, forkedFromId?: string): string {
  return JSON.stringify({
    timestamp: "2026-06-28T10:00:00.000Z",
    type: "session_meta",
    payload: {
      cwd: "/workspace/project",
      cli_version: "0.40.0",
      id,
      source: "exec",
      ...(forkedFromId ? { forked_from_id: forkedFromId } : {}),
    },
  });
}

function codexCollectorFor(bodies: { id: string; body: string }[]): {
  collector: HarnessCollector;
  sources: string[];
} {
  const root = makeTempDir("iss7625-codex-");
  const dayDir = path.join(root, "2026", "06", "28");
  mkdirSync(dayDir, { recursive: true });
  const sources = bodies.map(({ id, body }, index) => {
    const source = path.join(
      dayDir,
      `rollout-2026-06-28T10-00-0${index}-${id}.jsonl`
    );
    writeFileSync(source, body, "utf8");
    return source;
  });
  const collector = createCodexCollector({
    sessionsDir: root,
    archivedDir: path.join(root, "archived"),
    listSources: () => sources,
  });
  return { collector, sources };
}

function reasonsFor(quality: NormalizedParseQuality): ImportIngestFailure[] {
  const reasons: ImportIngestFailure[] = [];
  reportUnreadableParseIngestFailures((reason) => {
    reasons.push(reason);
  }, quality);
  return reasons;
}

test("ISS-7625: an all-malformed Claude transcript carries its counts out of the WORKER parse", async () => {
  const { collector, source } = claudeCollectorFor(ALL_MALFORMED_BODY);
  resetWorkerCollectorsForTesting(() => collector);

  const parsed = await parseHistoricalSource(Harness.Claude, source);

  assert.deepEqual(
    parsed.sessions,
    [],
    "fixture precondition: an unreadable transcript yields no session"
  );
  const quality = parsed.unreadableParseQuality;
  assert.ok(
    quality,
    "the out-of-process parse must return the counts as DATA — the main process holds the sink, and a sink cannot reach it from the worker"
  );
  assert.equal(quality.totalLines, 3);
  assert.equal(quality.malformedLines, 3);
  assert.deepEqual(
    reasonsFor(quality),
    [ImportIngestFailure.SessionParseUnreadable],
    "every line was lost, so this is unreadable exactly once — not degraded, and not silent"
  );
});

test("ISS-7625: an all-malformed Codex rollout carries its counts out of the WORKER parse", async () => {
  const { collector, sources } = codexCollectorFor([
    { id: PARENT_ROLLOUT_ID, body: ALL_MALFORMED_BODY },
  ]);
  resetWorkerCollectorsForTesting(() => collector);

  const parsed = await parseHistoricalSource(Harness.Codex, sources[0] ?? "");

  assert.deepEqual(parsed.sessions, []);
  const quality = parsed.unreadableParseQuality;
  assert.ok(
    quality,
    "the Codex core dropped `totalLines`/`malformedLines` as function locals on its no-timestamp return"
  );
  assert.equal(quality.totalLines, 3);
  assert.equal(quality.malformedLines, 3);
  assert.deepEqual(reasonsFor(quality), [
    ImportIngestFailure.SessionParseUnreadable,
  ]);
});

test("ISS-7625: the counts survive the worker response schema round trip", async () => {
  const { collector, source } = claudeCollectorFor(ALL_MALFORMED_BODY);
  resetWorkerCollectorsForTesting(() => collector);
  const parsed = await parseHistoricalSource(Harness.Claude, source);
  const quality = parsed.unreadableParseQuality;
  assert.ok(quality);

  const response = createHistoricalParseWorkerParsedResponse(
    "req-round-trip",
    [],
    undefined,
    undefined,
    quality
  );
  const result = historicalParseWorkerResponseSchema.safeParse(
    JSON.parse(JSON.stringify(response))
  );

  assert.equal(
    result.success,
    true,
    `the envelope carrying the counts must validate: ${result.success ? "" : JSON.stringify(result.error?.issues)}`
  );
  const carried =
    result.success &&
    result.data.type === HistoricalParseWorkerResponseType.Parsed
      ? result.data.unreadableParseQuality
      : undefined;
  assert.deepEqual(
    carried,
    quality,
    "a stripped field is how this signal would go missing in silence, so the whole record must cross the boundary"
  );
});

test("ISS-7625: a pre-change worker payload still validates, and the field is OMITTED when absent", () => {
  const response = createHistoricalParseWorkerParsedResponse("req-empty", []);
  assert.ok(
    !("unreadableParseQuality" in response),
    "the key must be absent, not present-and-null"
  );

  const preChange = historicalParseWorkerResponseSchema.safeParse({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId: "req-old-worker",
    sessions: [],
  });
  assert.equal(
    preChange.success,
    true,
    "a payload from a worker build that predates this field must validate unchanged"
  );
});

test("ISS-7625: the pass reports the failure on the worker path AND in process", async () => {
  const { collector, source } = claudeCollectorFor(ALL_MALFORMED_BODY);

  const inProcess: ImportIngestFailure[] = [];
  const inProcessInvoker = resolveParseInvoker(
    collector,
    undefined,
    (reason) => inProcess.push(reason),
    () => true
  );
  assert.deepEqual(await inProcessInvoker(source, () => undefined), []);
  assert.deepEqual(
    inProcess,
    [ImportIngestFailure.SessionParseUnreadable],
    "the in-process pass must report exactly once"
  );

  const viaWorker: ImportIngestFailure[] = [];
  const runner: HistoricalParseRunner = {
    parseSource: (): Promise<HistoricalParseResult> =>
      Promise.resolve({
        sessions: [],
        unreadableParseQuality: {
          totalLines: 3,
          malformedLines: 3,
          truncatedFinalLine: true,
        },
      }),
    stop: () => undefined,
  };
  const workerInvoker = resolveParseInvoker(
    collector,
    runner,
    (reason) => viaWorker.push(reason),
    () => true
  );
  assert.deepEqual(await workerInvoker(source, () => undefined), []);
  assert.deepEqual(
    viaWorker,
    [ImportIngestFailure.SessionParseUnreadable],
    "a main-process-only carry would report nothing here, which is the dead-on-arrival fix"
  );
});

test("ISS-7625: a readable transcript with no timestamp reports NOTHING", async () => {
  const readableNoTimestamp = `${JSON.stringify({
    type: "summary",
    summary: "no timestamp anywhere",
  })}\n`;
  const { collector, source } = claudeCollectorFor(readableNoTimestamp);
  resetWorkerCollectorsForTesting(() => collector);

  const parsed = await parseHistoricalSource(Harness.Claude, source);

  assert.deepEqual(parsed.sessions, []);
  const quality = parsed.unreadableParseQuality;
  assert.ok(quality, "the counts are still carried — they are simply clean");
  assert.equal(quality.malformedLines, 0);
  assert.deepEqual(
    reasonsFor(quality),
    [],
    "a clean parse warrants no ingest failure, however empty its result"
  );
});

test("ISS-7625: a Codex child rollout with a present parent reports NOTHING", async () => {
  const { collector, sources } = codexCollectorFor([
    { id: PARENT_ROLLOUT_ID, body: `${rolloutMetaLine(PARENT_ROLLOUT_ID)}\n` },
    {
      id: CHILD_ROLLOUT_ID,
      body: `${rolloutMetaLine(CHILD_ROLLOUT_ID, PARENT_ROLLOUT_ID)}\n`,
    },
    { id: UNREADABLE_ROLLOUT_ID, body: ALL_MALFORMED_BODY },
  ]);
  const [, childSource, unreadableSource] = sources;

  await collector.parse(unreadableSource ?? "");

  const sessions = await collector.parse(childSource ?? "");

  assert.deepEqual(
    sessions,
    [],
    "fixture precondition: a child with a present parent yields no session of its own"
  );
  assert.equal(
    collector.takeUnreadableParseQuality?.(),
    undefined,
    "the child is filtered out BEFORE the parser runs, and the slot must be cleared at the START of every parse, or a healthy source inherits the previous one's failure"
  );
});

test("ISS-7625: a CollectorManager pass reports the failure through onIngestFailure", async () => {
  const { collector, source } = claudeCollectorFor(ALL_MALFORMED_BODY);
  const reasons: ImportIngestFailure[] = [];
  const stateDir = path.join(path.dirname(source), "state");
  await new Promise<void>((resolve) => {
    const manager = new CollectorManager({
      importer: {
        importSession: async () => ({ skipped: false, reactivated: false }),
      },
      stateDir,
      emit: () => undefined,
      getCollectionMode: () => "disabled",
      catchupPollMs: null,
      cooperativeDelay: async () => undefined,
      onIngestFailure: (reason) => {
        reasons.push(reason);
      },
      onBootImportComplete: async () => {
        await manager.stop();
        resolve();
      },
      collectors: [collector],
    });
    manager.start();
  });

  assert.deepEqual(
    reasons,
    [ImportIngestFailure.SessionParseUnreadable],
    "a real import pass over an all-malformed source must emit the counter exactly once"
  );
});

test("ISS-7625: a report from a SUPERSEDED pass is suppressed", () => {
  const quality: NormalizedParseQuality = {
    totalLines: 3,
    malformedLines: 3,
    truncatedFinalLine: true,
  };
  const live: ImportIngestFailure[] = [];
  createUnreadableParseReporter(
    (reason) => live.push(reason),
    () => true
  )(quality);
  const superseded: ImportIngestFailure[] = [];
  createUnreadableParseReporter(
    (reason) => superseded.push(reason),
    () => false
  )(quality);

  assert.deepEqual(
    live,
    [ImportIngestFailure.SessionParseUnreadable],
    "the positive sibling: an active pass reports"
  );
  assert.deepEqual(superseded, [], "a superseded pass must not double-count");
});

test("ISS-7625: a no-session parse never borrows a reason that claims a session parsed", () => {
  const partiallyCorrupt: NormalizedParseQuality = {
    totalLines: 4,
    malformedLines: 1,
    truncatedFinalLine: false,
    unknownRecords: 2,
  };
  assert.deepEqual(
    parseQualityIngestFailures(partiallyCorrupt),
    [
      ImportIngestFailure.SessionParseDegraded,
      ImportIngestFailure.SessionRecordsUnrouted,
    ],
    "fixture precondition: the shared classifier does return both for this quality"
  );

  const reasons: ImportIngestFailure[] = [];
  reportUnreadableParseIngestFailures((reason) => {
    reasons.push(reason);
  }, partiallyCorrupt);

  assert.deepEqual(
    reasons,
    [],
    "only `unreadable` describes a source that produced nothing"
  );
});

test("ISS-8142: a THROWING onIngestFailure sink never reaches the import pipeline", async () => {
  const { collector, sources } = codexCollectorFor([
    { id: UNREADABLE_ROLLOUT_ID, body: ALL_MALFORMED_BODY },
    { id: PARENT_ROLLOUT_ID, body: `${rolloutMetaLine(PARENT_ROLLOUT_ID)}\n` },
  ]);
  const [unreadableSource, healthySource] = sources;
  const imported: string[] = [];
  let sinkInvocations = 0;
  const stateDir = path.join(makeTempDir("iss8142-state-"), "state");
  const ingestStores = createMemoryIngestStoreProvider();

  await new Promise<void>((resolve) => {
    const manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          imported.push(session.sessionId);
          return { skipped: false, reactivated: false };
        },
      },
      stateDir,
      ingestStores: ingestStores.provider,
      emit: () => undefined,
      getCollectionMode: () => "disabled",
      catchupPollMs: null,
      cooperativeDelay: async () => undefined,
      onIngestFailure: () => {
        sinkInvocations += 1;
        throw new Error("exporter down");
      },
      onBootImportComplete: async () => {
        await manager.stop();
        resolve();
      },
      collectors: [collector],
    });
    manager.start();
  });

  assert.ok(
    sinkInvocations >= 1,
    "the throwing sink must actually have been invoked"
  );
  assert.ok(
    imported.includes(PARENT_ROLLOUT_ID),
    `the healthy rollout after the failing one must still be imported: ${JSON.stringify(imported)}`
  );

  const entries = ingestStores.catchupCache("codex").peek()?.entries ?? {};
  assert.ok(
    Object.hasOwn(entries, healthySource ?? ""),
    `the healthy source was marked seen: ${JSON.stringify(entries)}`
  );
  assert.ok(
    Object.hasOwn(entries, unreadableSource ?? ""),
    `the source whose sink threw was still marked seen: ${JSON.stringify(entries)}`
  );
});
