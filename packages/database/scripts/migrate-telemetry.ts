/**
 * Build-time migrate-deploy telemetry (ISS-4392, PLN-1523).
 *
 * Makes the P1002 migrate-lock storm queryable: one structured event per
 * schema-migrate carrying start/duration (⇒ concurrency), the serialize-gate
 * outcome, retry attempts, reset kind, and the P1002/ok outcome. Downstream, the
 * count of overlapping `[started_at, started_at+duration_ms]` windows (grouped by
 * `pghost_hash`) is concurrent-migrate volume (Axis A); `migrate_ms`/`reset_kind`
 * is per-migrate hold cost (Axis B). See FEA-4291 / FEA-3738 for what those axes
 * decide.
 *
 * ## Self-contained by design (no `@repo/observability`)
 * `packages/database` does not import `@repo/observability`, the same rule
 * `pool-telemetry.ts` and `AGENTS.md` state. So this reimplements the minimal agentless-intake path
 * from `@repo/observability`'s `log.ts` rather than importing it, and reads DD_*
 * straight from `process.env`.
 * These hand-rolled lines carry both `status` and `level`: Datadog reserves
 * `status` for severity, while `level` preserves the shared logger contract.
 *
 * The one `@repo/*` import is the Datadog site allowlist (ISS-5417). That is a
 * different case, and deliberately not covered by the rule above: `@repo/api` is
 * a DECLARED dependency of `@repo/database` (11 sibling modules under
 * `scripts/` already import `@repo/api/src/types/*`), so pnpm links it inside
 * the mcp image exactly as it does locally, and the module itself is a
 * zero-dependency constants leaf. What must not be imported here is
 * `@repo/observability`, which is not a dependency of this package at all.
 *
 * ## Why a standalone emitter and not the pool-telemetry sink
 * The migrate step runs as a build-time `tsx scripts/migrate.ts` process
 * (`prebuild`), NOT the Next.js server — so `apps/api`'s `register()` hook (which
 * calls `setPoolTelemetrySink`) never runs here. There is no injected sink to
 * reuse; this module owns its own dual sink.
 *
 * ## Dual sink (mirrors log.ts), gated + bounded
 *  1. Structured stdout, one JSON line per event — ALWAYS when running under
 *     Vercel (`env.VERCEL` set), greppable in the build log (the Vercel→Datadog
 *     log drain also picked it up until ISS-12796 deleted it on 2026-10-21).
 *     Zero deps, cannot fail the build.
 *  2. Agentless HTTPS POST to the Datadog logs intake — ONLY when `DD_API_KEY`
 *     is present. Events are buffered and sent as ONE batched body on
 *     `flushMigrateTelemetry()` (the preview-migrator walk migrates N schemas per
 *     process; per-event POST would be N × timeout). Bounded by `AbortSignal`
 *     AND a total flush deadline; NO retries on the deploy critical path.
 *
 * ## Never breaks or hangs the migrate
 * Every sink is wrapped in try/catch (warn once), and the flush is deadline-
 * bounded, so telemetry can neither throw into nor stall the migrate/deploy.
 *
 * ## No secret in the payload
 * Events are built from `PG*`/`VERCEL_*` env + the schema name only — NEVER from
 * the IAM-signed `databaseUrl` (which carries the token/password). `pghost_hash`
 * is a truncated SHA-256 of `PGHOST`, so the host is grouped without being
 * disclosed.
 *
 * No I/O or env reads at module load. Sibling-lib pattern, see `migrate-retry.ts`
 * / `pool-telemetry.ts`.
 */

import { createHash } from "node:crypto";
import {
  DEFAULT_DD_SITE,
  isAllowedDatadogSite,
} from "@repo/api/src/types/datadog-sites";

export const MigrateOutcome = {
  Ok: "ok",

  P1002: "p1002",
  OtherError: "other_error",

  DeadlineCut: "deadline_cut",
} as const;
export type MigrateOutcome =
  (typeof MigrateOutcome)[keyof typeof MigrateOutcome];

const MIGRATE_OUTCOME_IS_TERMINAL = {
  [MigrateOutcome.Ok]: true,
  [MigrateOutcome.P1002]: true,
  [MigrateOutcome.OtherError]: true,
  [MigrateOutcome.DeadlineCut]: false,
} as const satisfies Record<MigrateOutcome, boolean>;

export type TerminalMigrateOutcome = {
  [K in MigrateOutcome]: (typeof MIGRATE_OUTCOME_IS_TERMINAL)[K] extends true
    ? K
    : never;
}[MigrateOutcome];

export const MigrateGateOutcome = {
  Acquired: "acquired",

  FailOpen: "fail_open",

  FailClosed: "fail_closed",
} as const;
export type MigrateGateOutcome =
  (typeof MigrateGateOutcome)[keyof typeof MigrateGateOutcome];

export const MigrateExecutor = {
  PrismaCli: "prisma_cli",

  SqlReplay: "sql_replay",
} as const;
export type MigrateExecutor =
  (typeof MigrateExecutor)[keyof typeof MigrateExecutor];

export const MigrateResetKind = {
  None: "none",
  P3005: "p3005",
  P3009: "p3009",
  P3018: "p3018",
} as const;
export type MigrateResetKind =
  (typeof MigrateResetKind)[keyof typeof MigrateResetKind];

export type MigrateDeployEvent = {
  event: "migrate_deploy";
  /**
   * Stable per-run id (`deployment_id:schema:started_at`). The SAME event reaches
   * Datadog by TWO ingestion paths — the Vercel log drain (stdout, until
   * ISS-12796 deleted it on 2026-10-21) and the direct agentless POST — so a raw
   * row count double-counts when both are live. Downstream
   * metrics must `count_distinct(migrate_run_id)` (mirrors the pool-telemetry
   * one-source contract). Both copies carry the same id, so the two rows collapse.
   *
   * ISS-6837 adds a second way one run yields two DIFFERENT events under this id:
   * a deadline cut emits a partial row, and the abandoned migrate emits its
   * terminal row if it later ends. `count_distinct` still counts one run; read the
   * run's outcome as the LATEST row for the id, never an arbitrary one.
   */
  migrate_run_id: string;

  started_at: string;
  duration_ms: number;
  schema: string | null;
  is_preview: boolean;
  pgdatabase: string | null;

  pghost_hash: string | null;

  vercel_env: string | null;
  git_ref: string | null;
  commit_sha: string | null;
  deployment_id: string | null;
  at_head_skip: boolean;
  gate_outcome: MigrateGateOutcome | null;
  gate_wait_ms: number | null;

  migrate_started_at: string | null;
  migrate_executor: MigrateExecutor | null;
  migrate_ms: number | null;
  reset_kind: MigrateResetKind;
  outcome: MigrateOutcome;
  attempts: number | null;

  invalid_index_count: number | null;

  invalid_indexes: string[] | null;
};

export type MigrateTelemetryEnv = {
  pgdatabase: string | null;
  pghost_hash: string | null;
  vercel_env: string | null;
  git_ref: string | null;
  commit_sha: string | null;
  deployment_id: string | null;
};

const PGHOST_HASH_LENGTH = 12;

function hashHost(host: string): string {
  return createHash("sha256")
    .update(host)
    .digest("hex")
    .slice(0, PGHOST_HASH_LENGTH);
}

export function readMigrateTelemetryEnv(
  env: NodeJS.ProcessEnv
): MigrateTelemetryEnv {
  const host = env.PGHOST;
  return {
    pgdatabase: env.PGDATABASE ?? null,
    pghost_hash: host ? hashHost(host) : null,
    vercel_env: env.VERCEL_ENV ?? null,
    git_ref: env.VERCEL_GIT_COMMIT_REF ?? null,
    commit_sha: env.VERCEL_GIT_COMMIT_SHA ?? null,
    deployment_id: env.VERCEL_DEPLOYMENT_ID ?? env.VERCEL_URL ?? null,
  };
}

export type BuildMigrateEventInput = {
  env: MigrateTelemetryEnv;
  schema: string | null;
  isPreview: boolean;
  startedAt: string;
  durationMs: number;
  atHeadSkip: boolean;
  gateOutcome: MigrateGateOutcome | null;
  gateWaitMs: number | null;
  migrateStartedAt: string | null;

  migrateExecutor: MigrateExecutor | null;
  migrateMs: number | null;
  resetKind: MigrateResetKind;
  outcome: MigrateOutcome;
  attempts: number | null;

  invalidIndexes: string[] | null;
};

function makeMigrateRunId(input: BuildMigrateEventInput): string {
  return `${input.env.deployment_id ?? "unknown"}:${input.schema ?? "public"}:${input.startedAt}`;
}

export function buildMigrateEvent(
  input: BuildMigrateEventInput
): MigrateDeployEvent {
  return {
    event: "migrate_deploy",
    migrate_run_id: makeMigrateRunId(input),
    started_at: input.startedAt,
    duration_ms: input.durationMs,
    schema: input.schema,
    is_preview: input.isPreview,
    pgdatabase: input.env.pgdatabase,
    pghost_hash: input.env.pghost_hash,
    vercel_env: input.env.vercel_env,
    git_ref: input.env.git_ref,
    commit_sha: input.env.commit_sha,
    deployment_id: input.env.deployment_id,
    at_head_skip: input.atHeadSkip,
    gate_outcome: input.gateOutcome,
    gate_wait_ms: input.gateWaitMs,
    migrate_started_at: input.migrateStartedAt,
    migrate_executor: input.migrateExecutor,
    migrate_ms: input.migrateMs,
    reset_kind: input.resetKind,
    outcome: input.outcome,
    attempts: input.attempts,
    invalid_index_count: input.invalidIndexes?.length ?? null,
    invalid_indexes: input.invalidIndexes,
  };
}

export const DD_LOG_INTAKE_TIMEOUT_MS = 3000;
const DD_SOURCE = "migrate";
const DEFAULT_DD_SERVICE = "api";

type WarnKey = "sink_failed" | "flush_failed";
const warned: Record<WarnKey, boolean> = {
  sink_failed: false,
  flush_failed: false,
};

function warnOnce(key: WarnKey, message: string): void {
  if (warned[key]) {
    return;
  }
  warned[key] = true;
  console.warn(
    JSON.stringify({
      level: "warn",
      status: "warn",
      event: `migrate_telemetry.${key}`,
      message,
    })
  );
}

const buffer: MigrateDeployEvent[] = [];

export type MigrateFetch = (
  url: string,
  init: RequestInit
) => Promise<Response>;

export type MigrateStdout = {
  writableLength: number;
  write: (chunk: string, callback: () => void) => void;
};

export type MigrateTelemetrySinkDeps = {
  env?: NodeJS.ProcessEnv;
  logImpl?: (line: string) => void;
  fetchImpl?: MigrateFetch;

  scheduleDeadline?: (ms: number, onFire: () => void) => void;

  stdoutImpl?: MigrateStdout;
};

export function recordMigrateEvent(
  event: MigrateDeployEvent,
  deps: MigrateTelemetrySinkDeps = {}
): void {
  const env = deps.env ?? process.env;

  if (!env.VERCEL) {
    return;
  }
  try {
    buffer.push(event);
    const log = deps.logImpl ?? console.log;
    log(
      JSON.stringify({
        ddsource: DD_SOURCE,
        service: env.DD_SERVICE ?? DEFAULT_DD_SERVICE,
        message: "migrate_deploy",
        ...event,
        level: "info",
        status: "info",
      })
    );
  } catch {
    warnOnce(
      "sink_failed",
      "migrate telemetry: stdout sink threw; event dropped."
    );
  }
}

function toIntakeEntry(
  event: MigrateDeployEvent,
  service: string
): Record<string, unknown> {
  return {
    ddsource: DD_SOURCE,
    service,
    message: "migrate_deploy",
    ...event,
    level: "info",
    status: "info",
  };
}

/**
 * Flush telemetry before the caller may `process.exit()`:
 *  1. When `DD_API_KEY` is present, POST the buffered events to the Datadog logs
 *     intake as ONE batched request (bounded by `AbortSignal` AND a total
 *     deadline; NO retries). A rejection or non-2xx warns once so a dead direct
 *     sink is visible (it is NOT silently treated as success).
 *  2. ALWAYS drain stdout — the structured lines already written by
 *     `recordMigrateEvent` go to the build log (and reached Datadog via the
 *     Vercel log drain until 2026-10-21, ISS-12796), and a forced
 *     `process.exit()` can truncate the last line on Vercel's async stdout pipe.
 * Clears the buffer regardless. Never throws.
 */
export async function flushMigrateTelemetry(
  deps: MigrateTelemetrySinkDeps = {}
): Promise<void> {
  const env = deps.env ?? process.env;
  const events = buffer.splice(0, buffer.length);
  try {
    await raceDeadline(flushWork(events, env, deps), deps);
  } catch {
    warnOnce(
      "flush_failed",
      "migrate telemetry: flush failed; events dropped."
    );
  }
}

function flushWork(
  events: MigrateDeployEvent[],
  env: NodeJS.ProcessEnv,
  deps: MigrateTelemetrySinkDeps
): Promise<void> {
  const work: Promise<void>[] = [drainStdout(deps)];
  const apiKey = env.DD_API_KEY;
  if (apiKey && events.length > 0) {
    work.push(postEvents(events, apiKey, env, deps));
  }
  return Promise.all(work).then(() => undefined);
}

function postEvents(
  events: MigrateDeployEvent[],
  apiKey: string,
  env: NodeJS.ProcessEnv,
  deps: MigrateTelemetrySinkDeps
): Promise<void> {
  const site = env.DD_SITE || DEFAULT_DD_SITE;
  if (!isAllowedDatadogSite(site)) {
    warnOnce(
      "flush_failed",
      `migrate telemetry: DD_SITE "${site}" is not an allowed Datadog site; skipping POST.`
    );
    return Promise.resolve();
  }
  const service = env.DD_SERVICE ?? DEFAULT_DD_SERVICE;
  const fetchImpl = deps.fetchImpl ?? fetch;
  return fetchImpl(`https://http-intake.logs.${site}/api/v2/logs`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "DD-API-KEY": apiKey,
    },
    body: JSON.stringify(events.map((e) => toIntakeEntry(e, service))),
    signal: AbortSignal.timeout(DD_LOG_INTAKE_TIMEOUT_MS),

    redirect: "error",
  }).then(
    (response) => {
      if (!response.ok) {
        warnOnce(
          "flush_failed",
          `migrate telemetry: intake returned ${response.status}.`
        );
      }
    },
    () => {
      warnOnce(
        "flush_failed",
        "migrate telemetry: intake POST failed (transport error)."
      );
    }
  );
}

function drainStdout(deps: MigrateTelemetrySinkDeps): Promise<void> {
  const out = deps.stdoutImpl ?? process.stdout;
  if (!out.writableLength) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    try {
      out.write("", () => resolve());
    } catch {
      resolve();
    }
  });
}

function raceDeadline(
  work: Promise<void>,
  deps: MigrateTelemetrySinkDeps
): Promise<void> {
  const schedule =
    deps.scheduleDeadline ??
    ((ms, onFire) => {
      const timer = setTimeout(onFire, ms);

      timer.unref?.();
    });
  const deadline = new Promise<void>((resolve) => {
    schedule(DD_LOG_INTAKE_TIMEOUT_MS, resolve);
  });
  return Promise.race([work, deadline]);
}

export type MigrateRunRecorderContext = {
  schema: string | null;
  isPreview: boolean;
  env: MigrateTelemetryEnv;
  now?: () => number;
  emit?: (event: MigrateDeployEvent) => void;
};

export type MigrateRunRecorder = {
  start(): void;
  setAtHeadSkip(value: boolean): void;
  setGate(outcome: MigrateGateOutcome, waitMs: number): void;
  markMigrateStart(): void;

  setMigrateExecutor(executor: MigrateExecutor): void;
  markMigrateDone(): void;
  setAttempts(attempts: number): void;
  setResetKind(kind: MigrateResetKind): void;

  setInvalidIndexes(names: string[]): void;
  finish(outcome: TerminalMigrateOutcome): void;
};

type LiveMigrateRun = {
  schema: string | null;
  cutAtDeadline: () => void;
};

const liveRuns = new Set<LiveMigrateRun>();

export function createMigrateRunRecorder(
  ctx: MigrateRunRecorderContext
): MigrateRunRecorder {
  const now = ctx.now ?? Date.now;
  const emit = ctx.emit ?? ((event) => recordMigrateEvent(event));

  let startedAtMs: number | null = null;
  let startedAtIso = "";
  let atHeadSkip = false;
  let gateOutcome: MigrateGateOutcome | null = null;
  let gateWaitMs: number | null = null;
  let migrateStartMs: number | null = null;
  let migrateStartedIso: string | null = null;
  let migrateExecutor: MigrateExecutor | null = null;
  let migrateMs: number | null = null;
  let attempts: number | null = null;
  let resetKind: MigrateResetKind = MigrateResetKind.None;
  let invalidIndexes: string[] | null = null;
  let finished = false;

  function emitEvent(outcome: MigrateOutcome): void {
    try {
      const endedAtMs = now();
      emit(
        buildMigrateEvent({
          env: ctx.env,
          schema: ctx.schema,
          isPreview: ctx.isPreview,
          startedAt: startedAtIso || new Date(endedAtMs).toISOString(),
          durationMs: startedAtMs === null ? 0 : endedAtMs - startedAtMs,
          atHeadSkip,
          gateOutcome,
          gateWaitMs,
          migrateStartedAt: migrateStartedIso,
          migrateExecutor,
          migrateMs,
          resetKind,
          outcome,
          attempts,
          invalidIndexes,
        })
      );
    } catch {
      warnOnce("sink_failed", "migrate telemetry: emit threw; event dropped.");
    }
  }

  const liveRun: LiveMigrateRun = {
    schema: ctx.schema,

    cutAtDeadline() {
      liveRuns.delete(liveRun);
      emitEvent(MigrateOutcome.DeadlineCut);
    },
  };

  return {
    start() {
      startedAtMs = now();
      startedAtIso = new Date(startedAtMs).toISOString();
      liveRuns.add(liveRun);
    },
    setAtHeadSkip(value) {
      atHeadSkip = value;
    },
    setGate(outcome, waitMs) {
      gateOutcome = outcome;
      gateWaitMs = waitMs;
    },
    setMigrateExecutor(executor) {
      migrateExecutor = executor;
    },
    markMigrateStart() {
      migrateStartMs = now();
      migrateStartedIso = new Date(migrateStartMs).toISOString();
    },
    markMigrateDone() {
      if (migrateStartMs !== null) {
        migrateMs = now() - migrateStartMs;
      }
    },
    setAttempts(value) {
      attempts = value;
    },
    setResetKind(kind) {
      resetKind = kind;
    },
    setInvalidIndexes(names) {
      invalidIndexes = names;
    },
    finish(outcome) {
      if (finished) {
        return;
      }
      finished = true;
      liveRuns.delete(liveRun);
      emitEvent(outcome);
    },
  };
}

export function cutMigrateRunsAtDeadline(schema: string | null): number {
  let cut = 0;
  for (const run of liveRuns) {
    if (run.schema === schema) {
      run.cutAtDeadline();
      cut += 1;
    }
  }
  return cut;
}

export function __resetMigrateTelemetryForTests(): void {
  buffer.length = 0;
  liveRuns.clear();
  warned.sink_failed = false;
  warned.flush_failed = false;
}
