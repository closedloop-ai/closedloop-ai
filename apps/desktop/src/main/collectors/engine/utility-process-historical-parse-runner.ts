import { fileURLToPath } from "node:url";
import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
import { reportCollectorRecordsDropped } from "../../telemetry/collector-records-dropped-telemetry.js";
import { CollectorRecordsDroppedReason } from "../../telemetry/telemetry-protocol.js";
import {
  createIdleTeardownTimer,
  HELPER_IDLE_TEARDOWN_MS,
  type IdleTeardownTimer,
} from "../../util/idle-teardown-timer.js";
import { forkElectronUtilityProcess } from "../../utility-process/electron-utility-process-fork.js";
import type { Harness, NormalizedSession } from "../types.js";
import {
  E2E_PARSE_QUARANTINE_ENABLED_VALUE,
  E2E_POISON_WORKER_CAPABILITY_ENV,
} from "./e2e-parse-quarantine-seam.js";
import type {
  AbortableHistoricalParseRunner,
  HistoricalParseRunner,
} from "./historical-parse-runner.js";
import type { HistoricalParseResult } from "./historical-parse-source.js";
import {
  createHistoricalWorkerStderrSummarizer,
  summarizeHistoricalWorkerResponseIssues,
} from "./historical-parse-worker-diagnostics.js";
import {
  errorFromHistoricalParseWorkerFailure,
  type HistoricalParseWorkerRequest,
  HistoricalParseWorkerRequestType,
  type HistoricalParseWorkerResponse,
  HistoricalParseWorkerResponseType,
  type HistoricalParseWorkerResumePoint,
  historicalParseWorkerRequestSchema,
  historicalParseWorkerResponseSchema,
  requestIdFromWorkerMessage,
} from "./historical-parse-worker-protocol.js";

const DEFAULT_PARSE_TIMEOUT_MS = 5 * 60_000;
const MAX_LOGGED_TRUNCATED_SESSION_IDS = 10;
const WORKER_STDIO: WorkerStdio = ["ignore", "ignore", "pipe"];

type WorkerStdio = ["ignore", "ignore", "pipe"];
type WorkerFatalErrorType = "FatalError";

type PendingParse = {
  resolve: (result: HistoricalParseResult) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
  child: HistoricalParseWorkerProcess;
  collectorKey: Harness;
  source: string;
  resumeAfter?: HistoricalParseWorkerResumePoint;
};

type HistoricalParseWorkerProcess = {
  stderr?: {
    on(event: "data", listener: (chunk: Buffer) => void): unknown;
  } | null;
  on(event: "message", listener: (message: unknown) => void): unknown;
  on(event: "exit", listener: (code: number | null) => void): unknown;
  on(
    event: "error",
    listener: (
      type: WorkerFatalErrorType,
      location: string,
      report: string
    ) => void
  ): unknown;
  postMessage(message: HistoricalParseWorkerRequest): void;
  kill(): void;
};

type HistoricalParseWorkerForkOptions = {
  serviceName: string;
  stdio: typeof WORKER_STDIO;
  env?: NodeJS.ProcessEnv;
};

type HistoricalParseWorkerFork = (
  modulePath: string,
  args: string[],
  options: HistoricalParseWorkerForkOptions
) => HistoricalParseWorkerProcess;

export function createUtilityProcessHistoricalParseRunner(options?: {
  log?: (message: string) => void;
  forkWorker?: HistoricalParseWorkerFork;
  parseTimeoutMs?: number;
  enablePoisonWorkerCapability?: boolean;
  idleTeardownMs?: number;
}): AbortableHistoricalParseRunner {
  return new UtilityProcessHistoricalParseRunner(
    options?.log ?? (() => {}),
    options?.forkWorker ?? forkHistoricalParseWorker,
    options?.parseTimeoutMs ?? DEFAULT_PARSE_TIMEOUT_MS,
    options?.enablePoisonWorkerCapability ?? false,
    options?.idleTeardownMs ?? HELPER_IDLE_TEARDOWN_MS
  );
}

class UtilityProcessHistoricalParseRunner implements HistoricalParseRunner {
  private readonly log: (message: string) => void;
  private readonly forkWorker: HistoricalParseWorkerFork;
  private readonly parseTimeoutMs: number;
  private readonly enablePoisonWorkerCapability: boolean;
  private readonly pending = new Map<string, PendingParse>();
  private readonly exitingChildren = new Set<HistoricalParseWorkerProcess>();
  private child: HistoricalParseWorkerProcess | null = null;
  private nextRequestId = 0;
  private dispatchTail: Promise<unknown> = Promise.resolve();
  private generation = 0;
  private readonly idleTeardown: IdleTeardownTimer;

  constructor(
    log: (message: string) => void,
    forkWorker: HistoricalParseWorkerFork,
    parseTimeoutMs: number,
    enablePoisonWorkerCapability: boolean,
    idleTeardownMs: number
  ) {
    this.log = log;
    this.forkWorker = forkWorker;
    this.parseTimeoutMs = parseTimeoutMs;
    this.enablePoisonWorkerCapability = enablePoisonWorkerCapability;
    this.idleTeardown = createIdleTeardownTimer(idleTeardownMs, () =>
      this.teardownIdleChild()
    );
  }

  parseSource(
    collectorKey: Harness,
    source: string,
    onDispatch?: () => void,
    resumeAfter?: HistoricalParseWorkerResumePoint,
    parsePolicy?: ParsePolicy
  ): Promise<HistoricalParseResult> {
    const enqueuedGeneration = this.generation;
    const dispatch = (): Promise<HistoricalParseResult> =>
      this.dispatchParse(
        collectorKey,
        source,
        onDispatch,
        enqueuedGeneration,
        resumeAfter,
        parsePolicy
      );
    const result = this.dispatchTail.then(dispatch, dispatch);
    this.dispatchTail = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  private dispatchParse(
    collectorKey: Harness,
    source: string,
    onDispatch?: () => void,
    enqueuedGeneration = this.generation,
    resumeAfter?: HistoricalParseWorkerResumePoint,
    parsePolicy?: ParsePolicy
  ): Promise<HistoricalParseResult> {
    if (enqueuedGeneration !== this.generation) {
      return Promise.reject(
        new Error("historical parse worker stopped before dispatch")
      );
    }
    const requestId = `historical-parse-${++this.nextRequestId}`;
    const parsedRequest = historicalParseWorkerRequestSchema.safeParse({
      type: HistoricalParseWorkerRequestType.ParseSource,
      requestId,
      collectorKey,
      source,
      ...(resumeAfter ? { resumeAfter } : {}),
      ...(parsePolicy ? { parsePolicy } : {}),
    });
    if (!parsedRequest.success) {
      return Promise.reject(new Error("invalid historical parse request"));
    }
    const request = parsedRequest.data;
    this.idleTeardown.cancel();
    let child: HistoricalParseWorkerProcess;
    try {
      child = this.ensureChild();
    } catch (error) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error))
      );
    }
    const parse = new Promise<HistoricalParseResult>((resolve, reject) => {
      const timeout = setTimeout(() => {
        const error = new Error("historical parse worker timed out");
        this.rejectPendingForChild(child, error);
        this.killChild(child);
      }, this.parseTimeoutMs);
      timeout.unref();
      this.pending.set(requestId, {
        resolve,
        reject,
        timeout,
        child,
        collectorKey,
        source,
        ...(resumeAfter ? { resumeAfter } : {}),
      });
      try {
        onDispatch?.();
      } catch {}
      try {
        child.postMessage(request);
      } catch (error) {
        clearTimeout(timeout);
        this.pending.delete(requestId);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    const armIfQuiet = () => this.armIdleTeardownIfQuiet();
    parse.then(armIfQuiet, armIfQuiet);
    return parse;
  }

  stop(): void {
    this.idleTeardown.cancel();
    this.generation += 1;
    this.rejectPending(new Error("historical parse worker stopped"));
    this.exitingChildren.clear();
    this.killChild();
  }

  abortInFlightParse(): void {
    const child = this.child;
    if (!child) {
      return;
    }
    this.rejectPendingForChild(
      child,
      new Error("historical parse worker aborted (per-source watchdog)")
    );
    this.killChild(child);
  }

  private ensureChild(): HistoricalParseWorkerProcess {
    if (this.child) {
      return this.child;
    }
    const workerPath = fileURLToPath(
      new URL("./historical-parse-worker.js", import.meta.url)
    );
    const workerEnv = this.buildWorkerEnv();
    const child = this.forkWorker(
      workerPath,
      [],
      workerEnv === undefined
        ? { serviceName: "closedloop-historical-parser", stdio: WORKER_STDIO }
        : {
            serviceName: "closedloop-historical-parser",
            stdio: WORKER_STDIO,
            env: workerEnv,
          }
    );
    child.on("message", (message) => this.handleMessage(child, message));
    child.on("exit", (code) => this.handleChildExit(child, code));
    child.on("error", (type, location) =>
      this.handleChildError(child, type, location)
    );
    const stderrSummarizer = createHistoricalWorkerStderrSummarizer();
    let stderrFlushed = false;
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderrFlushed) {
        return;
      }
      const summary = stderrSummarizer.push(chunk);
      if (summary) {
        this.log(summary);
      }
    });
    const flushWorkerStderr = () => {
      stderrFlushed = true;
      const summary = stderrSummarizer.flush();
      if (summary) {
        this.log(summary);
      }
    };
    child.on("exit", () => setImmediate(flushWorkerStderr));
    this.child = child;
    return child;
  }

  private handleMessage(
    child: HistoricalParseWorkerProcess,
    message: unknown
  ): void {
    if (!(this.child === child || this.exitingChildren.has(child))) {
      return;
    }
    const parsedResponse =
      historicalParseWorkerResponseSchema.safeParse(message);
    if (!parsedResponse.success) {
      const requestId = requestIdFromWorkerMessage(message);
      const error = new Error(
        requestId
          ? `historical parse worker sent an invalid response for ${requestId}`
          : "historical parse worker sent an invalid response"
      );
      this.rejectPendingForChild(child, error);
      this.killChild(child);
      this.log(
        `${error.message}: ${summarizeHistoricalWorkerResponseIssues(parsedResponse.error)}`
      );
      return;
    }
    this.resolveResponse(child, parsedResponse.data);
  }

  private handleChildExit(
    child: HistoricalParseWorkerProcess,
    code: number | null
  ): void {
    if (this.child !== child) {
      return;
    }
    this.child = null;
    this.exitingChildren.add(child);
    setImmediate(() => {
      this.exitingChildren.delete(child);
      this.rejectPendingForChild(
        child,
        new Error(`historical parse worker exited with code ${String(code)}`)
      );
    });
  }

  private handleChildError(
    child: HistoricalParseWorkerProcess,
    type: WorkerFatalErrorType,
    location: string
  ): void {
    if (this.child !== child) {
      return;
    }
    const message = `historical parse worker error: ${type} at ${location}`;
    this.log(message);
    this.rejectPendingForChild(child, new Error(message));
    this.killChild(child);
  }

  private resolveResponse(
    child: HistoricalParseWorkerProcess,
    response: HistoricalParseWorkerResponse
  ): void {
    if (
      response.type === HistoricalParseWorkerResponseType.Failed &&
      response.fatal
    ) {
      const error = errorFromHistoricalParseWorkerFailure(response);
      this.rejectPendingForChild(child, error);
      this.killChild(child);
      if (response.diagnostic) {
        this.log(`${response.message}: ${response.diagnostic}`);
      }
      return;
    }

    const pending = this.pending.get(response.requestId);
    if (!(pending && pending.child === child)) {
      return;
    }
    this.pending.delete(response.requestId);
    clearTimeout(pending.timeout);
    if (response.type === HistoricalParseWorkerResponseType.Parsed) {
      this.reportDroppedSessions(response, pending);
      this.reportTokenSeriesTruncation(response.sessions);
      pending.resolve({
        sessions: response.sessions,
        ...(response.withheldOpencodeSubagents
          ? { withheldOpencodeSubagents: response.withheldOpencodeSubagents }
          : {}),
        ...(response.droppedSessions
          ? { droppedSessions: response.droppedSessions }
          : {}),
        ...(response.collectorLog
          ? { collectorLog: response.collectorLog }
          : {}),
        ...(response.unreadableParseQuality
          ? { unreadableParseQuality: response.unreadableParseQuality }
          : {}),
        ...(response.resumeAfter ? { resumeAfter: response.resumeAfter } : {}),
      });
      return;
    }
    const error = errorFromHistoricalParseWorkerFailure(response);
    if (response.diagnostic) {
      this.log(`${response.message}: ${response.diagnostic}`);
    }
    pending.reject(error);
  }

  private reportDroppedSessions(
    response: Extract<
      HistoricalParseWorkerResponse,
      { type: typeof HistoricalParseWorkerResponseType.Parsed }
    >,
    pending: PendingParse
  ): void {
    const droppedSessions = response.droppedSessions;
    if (!droppedSessions || droppedSessions <= 0) {
      return;
    }
    if (resumeAdvanced(pending.resumeAfter, response.resumeAfter)) {
      this.log(
        `historical parse: response budget deferred ${droppedSessions} whole session(s) to a later pass; harness=${pending.collectorKey} source=${pending.source} resumes after session ${response.resumeAfter?.sessionId} (index ${response.resumeAfter?.sessionIndex})`
      );
      return;
    }
    this.log(
      `historical parse: response budget dropped ${droppedSessions} whole session(s); harness=${pending.collectorKey} source=${pending.source} imported a SUBSET of its parse${pending.resumeAfter ? ` (the resume from index ${pending.resumeAfter.sessionIndex} did not advance — the store moved under it)` : ""}`
    );
    reportCollectorRecordsDropped({
      reason: CollectorRecordsDroppedReason.SessionResponseBudget,
      count: droppedSessions,
    });
  }

  private reportTokenSeriesTruncation(sessions: NormalizedSession[]): void {
    let droppedRecords = 0;
    let truncatedSessions = 0;
    const namedSessionIds: string[] = [];
    for (const session of sessions) {
      if (session.tokenSeriesTruncation) {
        droppedRecords += session.tokenSeriesTruncation.droppedRecords;
        truncatedSessions++;
        if (namedSessionIds.length < MAX_LOGGED_TRUNCATED_SESSION_IDS) {
          namedSessionIds.push(session.sessionId);
        }
      }
    }
    if (droppedRecords === 0) {
      return;
    }
    const elided = truncatedSessions - namedSessionIds.length;
    this.log(
      `historical parse: response budget dropped ${droppedRecords} tokenSeries record(s) across ${truncatedSessions} session(s): ${namedSessionIds.join(", ")}${elided > 0 ? ` (+${elided} more)` : ""}`
    );
    reportCollectorRecordsDropped({
      reason: CollectorRecordsDroppedReason.TokenSeriesResponseBudget,
      count: droppedRecords,
    });
  }

  private killChild(child = this.child): void {
    if (this.child === child) {
      this.child = null;
    }
    if (child) {
      this.exitingChildren.delete(child);
    }
    child?.kill();
  }

  private armIdleTeardownIfQuiet(): void {
    if (this.child && this.pending.size === 0) {
      this.idleTeardown.arm();
    }
  }

  private teardownIdleChild(): void {
    if (this.pending.size === 0) {
      this.killChild();
    }
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private rejectPendingForChild(
    child: HistoricalParseWorkerProcess,
    error: Error
  ): void {
    for (const [requestId, pending] of this.pending) {
      if (pending.child !== child) {
        continue;
      }
      this.pending.delete(requestId);
      clearTimeout(pending.timeout);
      pending.reject(error);
    }
  }

  private buildWorkerEnv(): NodeJS.ProcessEnv | undefined {
    if (this.enablePoisonWorkerCapability) {
      return {
        ...process.env,
        [E2E_POISON_WORKER_CAPABILITY_ENV]: E2E_PARSE_QUARANTINE_ENABLED_VALUE,
      };
    }
    if (process.env[E2E_POISON_WORKER_CAPABILITY_ENV] === undefined) {
      return;
    }
    const stripped = { ...process.env };
    delete stripped[E2E_POISON_WORKER_CAPABILITY_ENV];
    return stripped;
  }
}

function resumeAdvanced(
  sent: HistoricalParseWorkerResumePoint | undefined,
  received: HistoricalParseWorkerResumePoint | undefined
): boolean {
  if (!received) {
    return false;
  }
  return sent === undefined || received.sessionIndex > sent.sessionIndex;
}

function forkHistoricalParseWorker(
  modulePath: string,
  args: string[],
  options: HistoricalParseWorkerForkOptions
): HistoricalParseWorkerProcess {
  return forkElectronUtilityProcess(modulePath, args, options);
}
