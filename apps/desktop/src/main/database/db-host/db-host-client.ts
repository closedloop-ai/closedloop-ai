import { fileURLToPath } from "node:url";
import { isBackgroundDbRead } from "../../../shared/db-host-call-priority.js";
import { DbHostExitError } from "../../../shared/db-host-exit-error.js";
import { currentReadCancellationToken } from "../../../shared/db-host-read-cancellation.js";
import {
  DbHostShutdownError,
  DbHostShutdownReason,
  isGracefulDbHostExitCode,
} from "../../../shared/db-host-shutdown-error.js";
import { DesktopReadCancelledError } from "../../../shared/read-cancellation-contract.js";
import { writeRelayedDurableLog } from "../../logging/durable-log-sink.js";
import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
import { reportRefusedChildTelemetry } from "../../telemetry/db-host-telemetry-refusal.js";
import { emitRelayedChildTelemetry } from "../../telemetry/relayed-child-telemetry.js";
import type { DbHostExitDiagnostics } from "../../telemetry/telemetry-protocol.js";
import { sameUserIdentity } from "../../util/user-identity.js";
import { forkElectronUtilityProcess } from "../../utility-process/electron-utility-process-fork.js";
import { createDetachedCancelRing } from "./db-host-detached-cancels.js";
import { rebuildError } from "./db-host-error-rebuild.js";
import { describeUnexpectedDbHostExit } from "./db-host-exit-log.js";
import { MemoryPressureLevel } from "./db-host-memory-watchdog.js";
import { handleDbHostPostFailure, rejectAll } from "./db-host-post-failure.js";
import {
  type DbHostInitOptions,
  type DbHostRequest,
  DbHostRequestKind,
  DbHostResponseKind,
  type DbHostUserIdentity,
  isDbHostResponse,
} from "./db-host-protocol.js";
import {
  CRASH_WINDOW_MS,
  describeRestartExhausted,
  evaluateRestartBudget,
  RESTART_BACKOFF_MS,
  registerCrashAndComputeBackoff,
  restartAttemptBackoffMs,
  restartExhaustedError,
} from "./db-host-restart-budget.js";
import {
  type DbHostPending,
  settleDbHostResult,
} from "./db-host-result-assembly.js";
import { isAdmittedDuringShutdown } from "./db-host-shutdown-admission.js";

const WORKER_STDIO: WorkerStdio = ["ignore", "ignore", "pipe"];
type WorkerStdio = ["ignore", "ignore", "pipe"];

const DB_HOST_MEMORY_PRESSURE_STALE_MS = 6000;
const CLOSE_DRAIN_TIMEOUT_MS = 2000;
export const CLOSE_ACK_TIMEOUT_MS = 2000;

type DbHostProcess = {
  stderr?: {
    on(event: "data", listener: (chunk: Buffer) => void): unknown;
  } | null;
  on(event: "message", listener: (message: unknown) => void): unknown;
  on(event: "exit", listener: (code: number | null) => void): unknown;
  postMessage(message: DbHostRequest): void;
  kill(): void;
};

export type DbHostForkFn = (
  modulePath: string,
  args: string[],
  options: {
    serviceName: string;
    stdio: typeof WORKER_STDIO;
    execArgv?: string[];
  }
) => DbHostProcess;

type DbHostClientOptions = {
  onEmit: (sessionId: string) => void;
  onUnexpectedExit?: (event: DbHostExitDiagnostics) => void;
  onRestartExhausted?: (event: DbHostExitDiagnostics) => void;
  onSessionTerminal?: (notice: { sessionId: string; status: string }) => void;
  onLog: (message: string) => void;
  fork?: DbHostForkFn;
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
  now?: () => number;
};

export class DbHostClient {
  private child: DbHostProcess | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, DbHostPending>();
  private readonly inFlightInvokes = new Set<Promise<void>>();
  private closed = false;
  private closing = false;
  private readonly fork: DbHostForkFn;
  private initOptions: DbHostInitOptions | null = null;
  private identity: DbHostUserIdentity = null;
  private ready: Promise<void> = Promise.resolve();
  private restarting = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private resolveReady: (() => void) | null = null;
  private readonly recentCrashes: number[] = [];
  private latestRestartBackoffMs = RESTART_BACKOFF_MS;
  private restartAttempts = 0;
  private restartExhausted = false;
  private readonly cancelledWhileDetached = createDetachedCancelRing();
  private lastExitCode: number | null = null;
  private initRequestId: number | null = null;
  private readonly setTimeoutFn: typeof setTimeout;
  private readonly clearTimeoutFn: typeof clearTimeout;
  private lastMemoryPressure: {
    level: MemoryPressureLevel;
    atMs: number;
  } | null = null;
  private readonly now: () => number;

  constructor(private readonly options: DbHostClientOptions) {
    this.fork =
      options.fork ??
      ((modulePath, args, forkOptions) =>
        forkElectronUtilityProcess(
          modulePath,
          args,
          forkOptions
        ) as DbHostProcess);
    this.setTimeoutFn = options.setTimeoutFn ?? setTimeout;
    this.clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout;
    this.now = options.now ?? (() => Date.now());
  }

  isUnderMemoryPressure(): boolean {
    const last = this.lastMemoryPressure;
    if (last === null || last.level !== MemoryPressureLevel.High) {
      return false;
    }
    const ageMs = this.now() - last.atMs;
    return ageMs >= 0 && ageMs < DB_HOST_MEMORY_PRESSURE_STALE_MS;
  }

  start(init: DbHostInitOptions): Promise<void> {
    this.initOptions = init;
    this.identity = init.identity ?? null;
    this.ready = this.spawn(init);
    return this.ready;
  }

  private spawn(init: DbHostInitOptions): Promise<void> {
    const workerPath = fileURLToPath(
      new URL("./db-host-worker.js", import.meta.url)
    );
    const child = this.fork(workerPath, [], {
      serviceName: "closedloop-db-host",
      stdio: WORKER_STDIO,
    });
    this.child = child;
    child.stderr?.on("data", (chunk: Buffer) => {
      this.options.onLog(`db-host stderr: ${chunk.toString("utf8").trim()}`);
    });
    child.on("message", (message) => this.handleMessage(message));
    child.on("exit", (code) => this.handleExit(code));

    const id = this.nextId++;
    this.initRequestId = id;
    return new Promise<void>((resolve, reject) => {
      this.pending.set(id, { resolve: () => resolve(), reject });
      this.post({ kind: DbHostRequestKind.Init, id, options: init });
    }).then(() => {
      this.initRequestId = null;
      if (!sameUserIdentity(init.identity ?? null, this.identity)) {
        this.post({
          kind: DbHostRequestKind.SetUserIdentity,
          identity: this.identity,
        });
      }
    });
  }

  invoke(op: string, args: unknown[]): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(
        new DbHostShutdownError(
          DbHostShutdownReason.Closed,
          `db-host is closed (op: ${op})`
        )
      );
    }
    if (this.restartExhausted) {
      return Promise.reject(restartExhaustedError(this.lastExitCode, op));
    }
    let markSettled: () => void = () => {};
    const settled = new Promise<void>((resolveSettled) => {
      markSettled = resolveSettled;
    });
    this.inFlightInvokes.add(settled);
    const finishSettled = (): void => {
      markSettled();
      this.inFlightInvokes.delete(settled);
    };
    return this.ready.then(() => {
      if (this.closed || (this.closing && !isAdmittedDuringShutdown(op))) {
        finishSettled();
        throw new DbHostShutdownError(
          DbHostShutdownReason.Closing,
          `db-host is closing (op: ${op})`
        );
      }
      if (this.restartExhausted) {
        finishSettled();
        throw restartExhaustedError(this.lastExitCode, op);
      }
      if (!this.child) {
        finishSettled();
        throw new Error(`db-host is not running (op: ${op})`);
      }
      const cancellationToken = currentReadCancellationToken();
      if (
        cancellationToken !== undefined &&
        this.cancelledWhileDetached.has(cancellationToken)
      ) {
        finishSettled();
        throw new DesktopReadCancelledError();
      }
      const id = this.nextId++;
      return new Promise<unknown>((resolve, reject) => {
        this.pending.set(id, {
          resolve: (value) => {
            finishSettled();
            resolve(value);
          },
          reject: (error) => {
            finishSettled();
            reject(error);
          },
        });
        this.post({
          kind: DbHostRequestKind.Invoke,
          id,
          op,
          args,
          ...(isBackgroundDbRead() ? { background: true } : {}),
          ...(cancellationToken === undefined ? {} : { cancellationToken }),
        });
      });
    });
  }

  cancelRead(token: string): void {
    if (this.closed) {
      return;
    }
    if (!this.child) {
      this.cancelledWhileDetached.remember(token);
      return;
    }
    this.post({ kind: DbHostRequestKind.CancelRead, token });
  }

  /**
   * @internal Number of correlated requests still awaiting a reply. Exposed for
   * regression tests that must prove the correlation map is actually cleaned up
   * (e.g. after a clone-failure rejection); production code never reads it.
   */
  get pendingRequestCount(): number {
    return this.pending.size;
  }

  retainParsePolicy(parsePolicy: ParsePolicy): void {
    if (this.initOptions) {
      this.initOptions = { ...this.initOptions, parsePolicy };
    }
  }

  setUserIdentity(identity: DbHostUserIdentity): void {
    this.identity = identity;
    if (this.initOptions) {
      this.initOptions = { ...this.initOptions, identity };
    }
    if (this.closed || !this.child) {
      return;
    }
    this.post({ kind: DbHostRequestKind.SetUserIdentity, identity });
  }

  beginClosing(): void {
    this.closing = true;
    this.clearRestartTimer();
  }

  async close(): Promise<void> {
    const alreadyClosed = this.closed;
    this.closed = true;
    this.closing = true;
    this.clearRestartTimer();
    if (alreadyClosed || !this.child) {
      return;
    }
    await this.drainInFlight();
    const child = this.child;
    if (!child) {
      return;
    }
    const id = this.nextId++;
    const acknowledged = new Promise<void>((resolve) => {
      this.pending.set(id, {
        resolve: () => resolve(),
        reject: () => resolve(),
      });
      this.post({ kind: DbHostRequestKind.Close, id });
    });
    await this.raceCloseAck(id, acknowledged).finally(() => {
      child.kill();
    });
  }

  private raceCloseAck(id: number, acknowledged: Promise<void>): Promise<void> {
    let ackTimer: ReturnType<typeof setTimeout> | null = null;
    const budget = new Promise<void>((resolve) => {
      ackTimer = this.setTimeoutFn(() => {
        this.pending.delete(id);
        this.options.onLog(
          `db-host Close acknowledgement not received within ${CLOSE_ACK_TIMEOUT_MS}ms; killing child anyway`
        );
        resolve();
      }, CLOSE_ACK_TIMEOUT_MS);
    });
    return Promise.race([acknowledged, budget]).finally(() => {
      if (ackTimer != null) {
        this.clearTimeoutFn(ackTimer);
      }
    });
  }

  private async drainInFlight(): Promise<void> {
    const inFlight = [...this.inFlightInvokes];
    if (inFlight.length === 0) {
      return;
    }
    let drainTimer: ReturnType<typeof setTimeout> | null = null;
    const budget = new Promise<void>((resolve) => {
      drainTimer = this.setTimeoutFn(() => {
        this.options.onLog(
          `db-host shutdown drain hit its ${CLOSE_DRAIN_TIMEOUT_MS}ms budget with ${inFlight.length} op(s) still in flight; proceeding to close`
        );
        resolve();
      }, CLOSE_DRAIN_TIMEOUT_MS);
    });
    try {
      await Promise.race([Promise.all(inFlight).then(() => undefined), budget]);
    } finally {
      if (drainTimer != null) {
        this.clearTimeoutFn(drainTimer);
      }
    }
  }

  private post(request: DbHostRequest): void {
    try {
      this.child?.postMessage(request);
    } catch (error) {
      handleDbHostPostFailure({
        request,
        error,
        pending: this.pending,
        onLog: this.options.onLog,
      });
    }
  }

  private handleMessage(message: unknown): void {
    if (!isDbHostResponse(message)) {
      this.reportUnroutableChildTelemetry(message);
      return;
    }
    switch (message.kind) {
      case DbHostResponseKind.Emit:
        this.options.onEmit(message.sessionId);
        return;
      case DbHostResponseKind.SessionTerminal:
        this.options.onSessionTerminal?.({
          sessionId: message.sessionId,
          status: message.status,
        });
        return;
      case DbHostResponseKind.Log:
        this.options.onLog(message.message);
        return;
      case DbHostResponseKind.MemoryPressure:
        this.lastMemoryPressure = {
          level: message.level,
          atMs: this.now(),
        };
        return;
      case DbHostResponseKind.Telemetry:
        emitRelayedChildTelemetry(message.event);
        return;
      case DbHostResponseKind.DurableLog:
        writeRelayedDurableLog(message.level, message.line);
        return;
      case DbHostResponseKind.Ready: {
        const pending = this.pending.get(message.id);
        if (!pending) {
          return;
        }
        this.pending.delete(message.id);
        if (message.error) {
          pending.reject(rebuildError(message));
          return;
        }
        pending.resolve(undefined);
        return;
      }
      case DbHostResponseKind.Result:
      case DbHostResponseKind.ResultPage:
        settleDbHostResult(message, this.pending, (id, offset) =>
          this.post({ kind: DbHostRequestKind.ResultPagePull, id, offset })
        );
        return;
      default:
        return;
    }
  }

  private reportUnroutableChildTelemetry(message: unknown): void {
    reportRefusedChildTelemetry({ message, onLog: this.options.onLog });
  }

  private handleExit(code: number | null): void {
    const isExpectedShutdownExit =
      (this.closed || this.closing) && isGracefulDbHostExitCode(code);
    this.lastExitCode = code;
    const message = `db-host exited (code: ${code ?? "null"})`;
    const initStillPending =
      this.initRequestId !== null && this.pending.has(this.initRequestId);
    const rejectedOps = Math.max(
      0,
      this.pending.size - (initStillPending ? 1 : 0)
    );
    const abandoned = [...this.pending.values()];
    this.pending.clear();
    this.initRequestId = null;
    this.child = null;
    this.lastMemoryPressure = null;
    if (this.closed || this.closing) {
      rejectAll(
        abandoned,
        isExpectedShutdownExit
          ? new DbHostShutdownError(DbHostShutdownReason.Exited, message)
          : new Error(message)
      );
      return;
    }
    const backoffMs = registerCrashAndComputeBackoff(
      this.recentCrashes,
      Date.now()
    );
    this.latestRestartBackoffMs = backoffMs;
    const crashesInWindow = this.recentCrashes.length;
    const restartAlreadyInFlight = this.restarting;
    this.options.onLog(
      describeUnexpectedDbHostExit({
        code,
        crashesInWindow,
        backoffMs,
        crashWindowMs: CRASH_WINDOW_MS,
        restartAlreadyInFlight,
      })
    );
    this.options.onUnexpectedExit?.({
      exitCode: code,
      crashesInWindow,
      backoffMs,
      rejectedOps,
      restartAlreadyInFlight,
    });
    this.scheduleRestart();
    rejectAll(abandoned, new DbHostExitError(code, this.restarting, message));
  }

  private armRestartTimer(attempt: () => void): void {
    const verdict = evaluateRestartBudget(this.restartAttempts);
    if (!verdict.arm) {
      this.enterRestartExhausted();
      return;
    }
    this.restartAttempts = verdict.attempt;
    this.restarting = true;
    this.restartTimer = this.setTimeoutFn(attempt, this.latestRestartBackoffMs);
  }

  private enterRestartExhausted(): void {
    if (this.restartExhausted) {
      return;
    }
    this.restartExhausted = true;
    this.restarting = false;
    this.restartTimer = null;
    this.options.onLog(
      describeRestartExhausted(this.restartAttempts, this.lastExitCode)
    );
    this.options.onRestartExhausted?.({
      exitCode: this.lastExitCode,
      crashesInWindow: this.recentCrashes.length,
      backoffMs: this.latestRestartBackoffMs,
      rejectedOps: this.inFlightInvokes.size,
      restartAlreadyInFlight: false,
      restartAttempts: this.restartAttempts,
    });
    if (this.resolveReady) {
      const resolve = this.resolveReady;
      this.resolveReady = null;
      resolve();
    }
  }

  private scheduleRestart(): void {
    if (
      this.closed ||
      this.closing ||
      this.child ||
      this.restarting ||
      this.restartExhausted ||
      !this.initOptions
    ) {
      return;
    }
    this.restarting = true;
    const initAtSchedule = this.initOptions;
    this.ready = new Promise<void>((resolve) => {
      this.resolveReady = resolve;
      const settleReady = (): void => {
        this.resolveReady = null;
        resolve();
      };
      const attempt = (): void => {
        this.restartTimer = null;
        if (this.closed || this.closing) {
          this.restarting = false;
          settleReady();
          return;
        }
        const onSpawnFailed = (spawnError: unknown): void => {
          this.child = null;
          if (this.closed || this.closing) {
            this.restarting = false;
            settleReady();
            return;
          }
          this.options.onLog(
            `db-host restart failed, retrying: ${
              spawnError instanceof Error
                ? spawnError.message
                : String(spawnError)
            }`
          );
          this.latestRestartBackoffMs = Math.max(
            this.latestRestartBackoffMs,
            restartAttemptBackoffMs(this.restartAttempts)
          );
          this.armRestartTimer(attempt);
        };
        try {
          this.spawn(this.initOptions ?? initAtSchedule).then(() => {
            this.restarting = false;
            if (this.closed || this.closing) {
              this.killChild();
              settleReady();
              return;
            }
            if (!this.child) {
              this.armRestartTimer(attempt);
              return;
            }
            this.restartAttempts = 0;
            settleReady();
          }, onSpawnFailed);
        } catch (spawnError) {
          onSpawnFailed(spawnError);
        }
      };
      this.armRestartTimer(attempt);
    });
  }

  private clearRestartTimer(): void {
    if (this.restartTimer) {
      this.clearTimeoutFn(this.restartTimer);
      this.restartTimer = null;
    }
    this.restarting = false;
    if (this.resolveReady) {
      const resolve = this.resolveReady;
      this.resolveReady = null;
      resolve();
    }
  }

  private killChild(): void {
    const child = this.child;
    if (!child) {
      return;
    }
    this.child = null;
    try {
      child.kill();
    } catch (error) {
      this.options.onLog(
        `db-host kill during shutdown failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }
}
