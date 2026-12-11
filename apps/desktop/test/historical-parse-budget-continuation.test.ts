import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { parseHistoricalSource as boundedParseInvoker } from "../src/main/collectors/engine/collector-manager-pass-resources.js";
import {
  handleHistoricalParseRequest,
  resetWorkerCollectorsForTesting,
} from "../src/main/collectors/engine/historical-parse-source.js";
import { MIN_RESPONSE_TEXT_CAP } from "../src/main/collectors/engine/historical-parse-worker-limits-and-clamping.js";
import {
  createHistoricalParseWorkerFailedResponse,
  type HistoricalParseWorkerRequest,
  HistoricalParseWorkerRequestType,
  type HistoricalParseWorkerResponse,
  HistoricalParseWorkerResponseType,
  historicalParseWorkerRequestSchema,
  historicalParseWorkerResponseSchema,
  resolveHistoricalParseResumeOffset,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import { fitsResponseBudget } from "../src/main/collectors/engine/historical-parse-worker-response-budget.js";
import { createUtilityProcessHistoricalParseRunner } from "../src/main/collectors/engine/utility-process-historical-parse-runner.js";
import { createOpencodeCollector } from "../src/main/collectors/opencode/opencode-collector.js";
import {
  CollectorParseScope,
  Harness,
  type HarnessCollector,
  type NormalizedSession,
} from "../src/main/collectors/types.js";
import { rebuildParseSource } from "../src/main/dashboard/post-boot-maintenance.js";
import { Observability } from "../src/main/telemetry/observability.js";
import { CollectorRecordsDroppedReason } from "../src/main/telemetry/telemetry-protocol.js";
import type { EnrichedTelemetryEvent } from "../src/main/telemetry/telemetry-service.js";
import { makeSession } from "./historical-parse-worker-response-support.js";

const COUNT_BOUND_SESSIONS = 2000;
const COUNT_BOUND_NAME_LENGTH = 8000;
const MAX_PASSES = 8;
const ABANDONED_PASS = 0;

test("a budget-truncated source resumes across passes and lands every session exactly once", async () => {
  const all = countBoundSessions(COUNT_BOUND_SESSIONS);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "iss7696-"));
  const dbPath = path.join(dataDir, "opencode.db");
  fs.writeFileSync(dbPath, "");
  resetWorkerCollectorsForTesting(() => workerStubCollector(all));
  const children: FakeWorkerProcess[] = [];
  const runner = createUtilityProcessHistoricalParseRunner({
    forkWorker: () => {
      const child = new FakeWorkerProcess(handleHistoricalParseRequest);
      children.push(child);
      return child;
    },
  });
  const collector = createOpencodeCollector({
    dataDir,
    fingerprintPath: path.join(dataDir, "fingerprint"),
  });
  const parse = boundedParseInvoker(collector, runner);

  const deliveries: NormalizedSession[][] = [];
  const sealedPerPass: boolean[] = [];
  const listedBeforePass: string[][] = [];
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    listedBeforePass.push(collector.listSources());
    const snapshot = {
      fingerprint: collector.sourceFingerprint?.(dbPath) ?? null,
    };
    deliveries.push(await parse(dbPath, () => undefined));
    if (pass === ABANDONED_PASS) {
      sealedPerPass.push(false);
      continue;
    }
    sealedPerPass.push(
      collector.markSourceImported?.(dbPath, snapshot) !== false
    );
    if (sealedPerPass.at(-1)) {
      break;
    }
  }
  const listedAfterSeal = collector.listSources();
  runner.stop();
  resetWorkerCollectorsForTesting();
  fs.rmSync(dataDir, { recursive: true, force: true });

  assert.equal(
    fitsResponseBudget(all),
    false,
    "the fixture must be over budget to begin with, or it proves nothing"
  );
  assert.ok(
    COUNT_BOUND_NAME_LENGTH < MIN_RESPONSE_TEXT_CAP,
    "the name must sit below the response text floor, or this payload is not count-bound"
  );
  assert.ok(
    deliveries.length >= 4,
    `expected an abandoned pass plus at least three carrying ones, got ${deliveries.length}`
  );
  assert.deepEqual(
    sealedPerPass,
    [...deliveries.slice(0, -1).map(() => false), true],
    "every pass but the last must refuse the seal, and the last must take it"
  );

  assert.deepEqual(
    deliveries[1]?.map((session) => session.sessionId),
    deliveries[0]?.map((session) => session.sessionId),
    "a window no pass confirmed must be re-delivered whole on the next pass"
  );

  const confirmed = deliveries.slice(1);
  const firstWindow = confirmed[0] ?? [];
  assert.ok(
    firstWindow.length > 0 && firstWindow.length < COUNT_BOUND_SESSIONS
  );
  assert.equal(
    confirmed[1]?.[0]?.sessionId,
    all[firstWindow.length]?.sessionId,
    "the pass after a confirmed window must start at the first session it did not carry"
  );

  const deliveredIds = confirmed.flat().map((session) => session.sessionId);
  assert.equal(
    new Set(deliveredIds).size,
    deliveredIds.length,
    "no session may be delivered twice across the confirmed passes"
  );
  assert.deepEqual(
    deliveredIds,
    all.map((session) => session.sessionId),
    "the union of the windows must be the whole parse, in order and with no gap"
  );

  assert.deepEqual(
    listedBeforePass[0],
    [dbPath],
    "an unsealed store must still be listed for import"
  );
  assert.deepEqual(
    listedAfterSeal,
    [],
    "a sealed store whose bytes have not moved must not be re-parsed"
  );

  const requests = children.flatMap((child) => child.requests);
  assert.equal(
    requests[0]?.resumeAfter,
    undefined,
    "the first request of a source carries no continuation"
  );
  assert.equal(
    requests[1]?.resumeAfter,
    undefined,
    "the request after an ABANDONED window carries no continuation either — nothing confirmed it"
  );
  assert.deepEqual(
    requests[2]?.resumeAfter,
    {
      sessionIndex: firstWindow.length,
      sessionId: firstWindow.at(-1)?.sessionId,
    },
    "the request after a CONFIRMED window names the last session that window carried"
  );
  for (const response of children.flatMap((child) => child.responses)) {
    if (response.type === HistoricalParseWorkerResponseType.Parsed) {
      assert.equal(
        response.resumeAfter !== undefined &&
          response.droppedSessions === undefined,
        false,
        "a deferring response must never omit its dropped-session count"
      );
    }
  }
});

test("a resume token that no longer describes the parse restarts the source", async () => {
  const sessions = ["a", "b", "c", "d"].map((id) => makeSession(id));
  resetWorkerCollectorsForTesting(() => workerStubCollector(sessions));

  const resumed = await handleHistoricalParseRequest(
    parseRequest({ resumeAfter: { sessionIndex: 2, sessionId: "b" } })
  );
  const stale = await handleHistoricalParseRequest(
    parseRequest({ resumeAfter: { sessionIndex: 2, sessionId: "moved-away" } })
  );
  const shifted = await handleHistoricalParseRequest(
    parseRequest({ resumeAfter: { sessionIndex: 3, sessionId: "b" } })
  );
  resetWorkerCollectorsForTesting();

  assert.deepEqual(deliveredIds(resumed), ["c", "d"]);
  assert.deepEqual(
    deliveredIds(stale),
    ["a", "b", "c", "d"],
    "a cursor naming a session this parse no longer has must restart, never slice"
  );
  assert.deepEqual(
    deliveredIds(shifted),
    ["a", "b", "c", "d"],
    "a cursor whose session moved index must restart — slicing there would skip one"
  );
});

test("a request that carries no continuation parses the source from the beginning", async () => {
  const sessions = ["a", "b", "c"].map((id) => makeSession(id));
  resetWorkerCollectorsForTesting(() => workerStubCollector(sessions));

  const response = await handleHistoricalParseRequest(parseRequest({}));
  resetWorkerCollectorsForTesting();

  assert.deepEqual(
    deliveredIds(response),
    ["a", "b", "c"],
    "the pre-ISS-7696 request shape must behave exactly as it did"
  );
  assert.equal(resolveHistoricalParseResumeOffset(sessions, undefined), 0);
  const forwardCompatible = historicalParseWorkerRequestSchema.safeParse({
    type: HistoricalParseWorkerRequestType.ParseSource,
    requestId: "historical-parse-1",
    collectorKey: Harness.OpenCode,
    source: "/tmp/opencode.db",
    someFieldFromALaterBuild: 7,
  });
  assert.equal(forwardCompatible.success, true);
  assert.equal(
    Object.hasOwn(forwardCompatible.data ?? {}, "someFieldFromALaterBuild"),
    false
  );
  assert.equal(
    historicalParseWorkerRequestSchema.safeParse({
      type: HistoricalParseWorkerRequestType.ParseSource,
      requestId: "historical-parse-1",
      collectorKey: "unknown",
      source: "/tmp/session.jsonl",
    }).success,
    false
  );
});

test("a deferred window is not reported as a dropped one, and a droppable window still is", async () => {
  const telemetry: EnrichedTelemetryEvent[] = [];
  Observability.init({ telemetrySend: (event) => telemetry.push(event) });
  const logs: string[] = [];
  const runner = createUtilityProcessHistoricalParseRunner({
    log: (message) => logs.push(message),
    forkWorker: () =>
      new FakeWorkerProcess((request) =>
        Promise.resolve(
          request.source.endsWith("deferred.db")
            ? truncatedResponse(request.requestId, {
                sessionIndex: 1,
                sessionId: "delivered",
              })
            : truncatedResponse(request.requestId)
        )
      ),
  });

  await runner.parseSource(Harness.OpenCode, "/tmp/deferred.db");
  const dropsAfterAdvance = sessionBudgetDrops(telemetry).length;
  await runner.parseSource(Harness.OpenCode, "/tmp/deferred.db", undefined, {
    sessionIndex: 1,
    sessionId: "delivered",
  });
  const dropsAfterStall = sessionBudgetDrops(telemetry).length;
  await runner.parseSource(Harness.OpenCode, "/tmp/lost.db");
  runner.stop();

  assert.equal(
    dropsAfterAdvance,
    0,
    "a window that will be asked for again is not a loss, and must not fire the loss monitor"
  );
  assert.equal(
    logs.some((message) => message.includes("deferred 42 whole session(s)")),
    true,
    "the deferral still reaches the local log, naming where it resumes"
  );
  assert.equal(
    dropsAfterStall,
    1,
    "a resume that did not advance is the ISS-5854 under-import, and must reach the monitor"
  );
  assert.equal(
    logs.some((message) => message.includes("did not advance")),
    true,
    "the local log must say WHY this source stopped converging"
  );
  assert.deepEqual(
    sessionBudgetDrops(telemetry).map((drop) => drop.count),
    [42, 42]
  );
  assert.equal(
    logs.some((message) => message.includes("imported a SUBSET of its parse")),
    true
  );
});

test("the collector confirms a continuation only at the seal gate", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "iss7696-seal-"));
  fs.writeFileSync(path.join(dataDir, "opencode.db"), "");
  const dbPath = path.join(dataDir, "opencode.db");
  const collector = createOpencodeCollector({
    dataDir,
    fingerprintPath: path.join(dataDir, "fingerprint"),
  });
  const resumeAfter = { sessionIndex: 4, sessionId: "delivered-4" };

  await collector.applyParseSideReport?.({ droppedSessions: 9, resumeAfter });
  const beforeSealGate = collector.resumeAfterForSource?.(dbPath);
  const sealedTruncated = collector.markSourceImported?.(dbPath);
  const afterSealGate = collector.resumeAfterForSource?.(dbPath);
  await collector.applyParseSideReport?.({});
  const sealedWhole = collector.markSourceImported?.(dbPath);
  const afterCompletion = collector.resumeAfterForSource?.(dbPath);
  collector.resetIngestState?.();
  const afterReset = collector.resumeAfterForSource?.(dbPath);
  fs.rmSync(dataDir, { recursive: true, force: true });

  assert.equal(
    beforeSealGate,
    undefined,
    "a continuation the import has not consumed yet must not be handed out — the manager can still abandon that window"
  );
  assert.deepEqual(afterSealGate, resumeAfter);
  assert.equal(sealedTruncated, false, "a truncated load must not seal");
  assert.equal(sealedWhole, true, "the load that carries the tail seals");
  assert.equal(
    afterCompletion,
    undefined,
    "a completed source must not be asked to resume past its own end"
  );
  assert.equal(
    afterReset,
    undefined,
    "a reset collector keeps no cursor into a store it is about to re-read"
  );
});

test("a continuation is dropped once the store it was earned against has changed", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "iss7696-rebind-"));
  const dbPath = path.join(dataDir, "opencode.db");
  fs.writeFileSync(dbPath, "original-store");
  const collector = createOpencodeCollector({
    dataDir,
    fingerprintPath: path.join(dataDir, "fingerprint"),
  });
  const resumeAfter = { sessionIndex: 2, sessionId: "delivered-2" };

  await collector.applyParseSideReport?.({ droppedSessions: 5, resumeAfter });
  const parsedAgainst = collector.sourceFingerprint?.(dbPath) ?? null;
  const sealedTruncated = collector.markSourceImported?.(dbPath, {
    fingerprint: parsedAgainst,
  });
  const whileUnchanged = collector.resumeAfterForSource?.(dbPath);

  fs.writeFileSync(dbPath, "store-after-a-prefix-row-was-replaced");
  const afterStoreMoved = collector.resumeAfterForSource?.(dbPath);

  fs.rmSync(dataDir, { recursive: true, force: true });

  assert.ok(
    parsedAgainst,
    "the snapshot must carry a real parse-time fingerprint, or the promotion silently falls back to the CURRENT one and this test proves nothing about binding"
  );
  assert.equal(
    sealedTruncated,
    false,
    "a truncated load must still refuse the seal — the binding must not become a second way to seal short"
  );
  assert.deepEqual(
    whileUnchanged,
    resumeAfter,
    "an unchanged store must still resume, or the source never converges and this fix has only broken continuation"
  );
  assert.equal(
    afterStoreMoved,
    undefined,
    "a store that moved must restart from 0: the boundary check alone would accept a token whose prefix became [X, B] and skip X permanently"
  );
});

test("the data-revision rebuild cannot overwrite an ingest pass's continuation", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "iss7696-rebuild-"));
  const dbPath = path.join(dataDir, "opencode.db");
  fs.writeFileSync(dbPath, "");
  const collector = createOpencodeCollector({
    dataDir,
    fingerprintPath: path.join(dataDir, "fingerprint"),
  });
  const runner = createUtilityProcessHistoricalParseRunner({
    forkWorker: () =>
      new FakeWorkerProcess((request) =>
        Promise.resolve(
          truncatedResponse(request.requestId, {
            sessionIndex: 1,
            sessionId: "rebuilt-from-zero",
          })
        )
      ),
  });
  const rebuildParse = rebuildParseSource(() => runner);
  const ingestWindow = { sessionIndex: 900, sessionId: "ingest-window-end" };

  await collector.applyParseSideReport?.({
    droppedSessions: 12,
    resumeAfter: ingestWindow,
  });
  await rebuildParse(collector, dbPath);
  const sealed = collector.markSourceImported?.(dbPath);
  const confirmed = collector.resumeAfterForSource?.(dbPath);
  runner.stop();
  fs.rmSync(dataDir, { recursive: true, force: true });

  assert.deepEqual(
    confirmed,
    ingestWindow,
    "the seal must promote the window the IMPORT parked, not the one a rebuild re-read from zero"
  );
  assert.equal(sealed, false);
});

test("a rebuild's withheld record lands without clearing the import pass's seal latch", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "iss7696-withheld-"));
  const dbPath = path.join(dataDir, "opencode.db");
  fs.writeFileSync(dbPath, "");
  const recorded: string[] = [];
  let recordShouldFail = true;
  const collector = createOpencodeCollector({
    dataDir,
    fingerprintPath: path.join(dataDir, "fingerprint"),
    recordWithheld: (report) => {
      if (recordShouldFail) {
        throw new Error("withheld write failed");
      }
      recorded.push(report.sourcePath);
    },
  });

  await collector.applyParseSideReport?.({
    withheldOpencodeSubagents: { sourcePath: dbPath, roots: [] },
  });
  const sealedAfterFailure = collector.markSourceImported?.(dbPath);
  recordShouldFail = false;
  await collector.applyParseSideReport?.({
    withheldOpencodeSubagents: {
      sourcePath: "/rebuilt/opencode.db",
      roots: [],
    },
    scope: CollectorParseScope.Rebuild,
  });
  const sealedAfterRebuild = collector.markSourceImported?.(dbPath);
  fs.rmSync(dataDir, { recursive: true, force: true });

  assert.equal(
    sealedAfterFailure,
    false,
    "a failed withheld write refuses the seal"
  );
  assert.equal(
    sealedAfterRebuild,
    false,
    "a rebuild's successful write must not answer the import pass's question about ITS OWN write"
  );
  assert.deepEqual(recorded, ["/rebuilt/opencode.db"]);
});

function countBoundSessions(total: number): NormalizedSession[] {
  return Array.from({ length: total }, (_, index) => ({
    ...makeSession(`count-bound-${index}`),
    name: "n".repeat(COUNT_BOUND_NAME_LENGTH),
  }));
}

function workerStubCollector(sessions: NormalizedSession[]): HarnessCollector {
  return {
    key: Harness.OpenCode,
    cacheName: "opencode",
    batch: true,
    allowUnscopedSourceAdmission: true,
    watchRoots: () => [],
    watchMatch: () => true,
    listSources: () => [],
    parse: () => Promise.resolve(sessions),
  };
}

function parseRequest(
  fields: Partial<HistoricalParseWorkerRequest>
): HistoricalParseWorkerRequest {
  return {
    type: HistoricalParseWorkerRequestType.ParseSource,
    requestId: "historical-parse-1",
    collectorKey: Harness.OpenCode,
    source: "/tmp/opencode.db",
    ...fields,
  };
}

function deliveredIds(response: HistoricalParseWorkerResponse): string[] {
  if (response.type !== HistoricalParseWorkerResponseType.Parsed) {
    throw new Error(`expected a parsed response, got ${response.message}`);
  }
  return response.sessions.map((session) => session.sessionId);
}

function truncatedResponse(
  requestId: string,
  resumeAfter?: { sessionIndex: number; sessionId: string }
): HistoricalParseWorkerResponse {
  return parsedEnvelope({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId,
    sessions: [makeSession("delivered")],
    droppedSessions: 42,
    ...(resumeAfter ? { resumeAfter } : {}),
  });
}

function parsedEnvelope(candidate: unknown): HistoricalParseWorkerResponse {
  const parsed = historicalParseWorkerResponseSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new Error(`invalid worker response fixture: ${parsed.error.message}`);
  }
  return parsed.data;
}

function sessionBudgetDrops(
  telemetry: readonly EnrichedTelemetryEvent[]
): Array<{ count: number }> {
  return telemetry.flatMap((event) => {
    const dropped = event.diagnostics?.collectorRecordsDropped;
    return dropped?.reason ===
      CollectorRecordsDroppedReason.SessionResponseBudget
      ? [{ count: dropped.count }]
      : [];
  });
}

class FakeWorkerProcess extends EventEmitter {
  readonly stderr = new EventEmitter();
  readonly requests: HistoricalParseWorkerRequest[] = [];
  readonly responses: HistoricalParseWorkerResponse[] = [];
  killed = false;
  private readonly respond: (
    request: HistoricalParseWorkerRequest
  ) => Promise<HistoricalParseWorkerResponse>;

  constructor(
    respond: (
      request: HistoricalParseWorkerRequest
    ) => Promise<HistoricalParseWorkerResponse>
  ) {
    super();
    this.respond = respond;
  }

  postMessage(request: HistoricalParseWorkerRequest): void {
    this.requests.push(request);
    this.respond(request).then(
      (response) => {
        this.responses.push(response);
        this.emit("message", response);
      },
      (error: unknown) => {
        this.emit(
          "message",
          createHistoricalParseWorkerFailedResponse(
            request.requestId,
            error instanceof Error ? error.message : String(error)
          )
        );
      }
    );
  }

  kill(): void {
    this.killed = true;
    this.emit("exit", 0);
  }
}
