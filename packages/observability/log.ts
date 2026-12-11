import {
  DEFAULT_DD_SITE,
  isAllowedDatadogSite,
} from "@repo/api/src/types/datadog-sites";
import type { z } from "zod";
import { isRetryableDatadogStatus } from "./datadog-retry";
import { keys } from "./keys";
import {
  BoundedLogBuffer,
  DatadogIntakeError,
  resolveMaxBufferEntries,
  type TelemetryDropStats,
  TelemetryFlushFailure,
} from "./log-buffer";
import {
  LOG_SAMPLE_RATE_KEY,
  LogLevel,
  logMinLevelSchema,
  logSampleRateSchema,
} from "./log-emit-rule";
import { isLoopbackUrl } from "./loopback-url";
import { redactLogValue } from "./redact";
import { resolveGitSha, resolveServerVersion } from "./telemetry/context";
import { KNOWN_ORIGINS, ORIGIN, type Origin } from "./telemetry/origin";
import { getTraceContext, toLogCorrelationFields } from "./trace-context";

export function isLogExportDisabled(): boolean {
  const flag = process.env.DD_LOGS_DISABLED;
  return flag === "1" || flag === "true";
}

function resolveExportTarget(apiKey: string | undefined, site: string) {
  if (apiKey && !isAllowedDatadogSite(site)) {
    console.error(
      `[observability] DD_SITE "${site}" is not an allowed Datadog site — log export disabled`
    );
    return undefined;
  }
  return apiKey;
}

const LOGS_INTAKE_PATH = "/api/v2/logs";

type LogExportTarget = { url: string; apiKey: string | undefined };

function resolveLogExportTarget(
  apiKey: string | undefined,
  site: string
): LogExportTarget | undefined {
  if (isLogExportDisabled()) {
    return undefined;
  }
  const forwarderUrl = process.env.DD_LOGS_FORWARDER_URL;
  if (forwarderUrl) {
    if (!isLoopbackUrl(forwarderUrl)) {
      console.error(
        "[observability] DD_LOGS_FORWARDER_URL is not a loopback HTTP(S) URL without credentials — log export disabled"
      );
      return undefined;
    }
    return {
      url: new URL(LOGS_INTAKE_PATH, forwarderUrl).toString(),
      apiKey: undefined,
    };
  }
  const key = resolveExportTarget(apiKey, site);
  return key
    ? {
        url: `https://http-intake.logs.${site}${LOGS_INTAKE_PATH}`,
        apiKey: key,
      }
    : undefined;
}

function loadConfig() {
  try {
    const env = keys();
    const site = env.DD_SITE ?? DEFAULT_DD_SITE;
    return {
      target: resolveLogExportTarget(env.DD_API_KEY, site),
      service: env.DD_SERVICE ?? "cl-unknown",
      env: env.DD_ENV ?? process.env.NODE_ENV ?? "development",
      minLevel: env.DD_LOGS_MIN_LEVEL ?? LogLevel.Debug,
      sampleRate: env.DD_LOGS_SAMPLE_RATE ?? 1,
    };
  } catch {
    const site = process.env.DD_SITE || DEFAULT_DD_SITE;
    return {
      target: resolveLogExportTarget(process.env.DD_API_KEY, site),

      service: process.env.DD_SERVICE || "cl-unknown",
      env: process.env.DD_ENV || process.env.NODE_ENV || "development",
      minLevel: readRawEmitSetting(
        "DD_LOGS_MIN_LEVEL",
        process.env.DD_LOGS_MIN_LEVEL,
        logMinLevelSchema,
        LogLevel.Debug
      ),
      sampleRate: readRawEmitSetting(
        "DD_LOGS_SAMPLE_RATE",
        process.env.DD_LOGS_SAMPLE_RATE,
        logSampleRateSchema,
        1
      ),
    };
  }
}

const DD: {
  target?: LogExportTarget;
  service: string;
  env: string;
  minLevel: LogLevel;
  sampleRate: number;
  version: string;
  gitSha: string;
} = {
  ...loadConfig(),
  version: resolveServerVersion(),
  gitSha: resolveGitSha(),
};

const LOG_LEVEL_SEVERITY: Record<LogLevel, number> = {
  [LogLevel.Debug]: 0,
  [LogLevel.Info]: 1,
  [LogLevel.Warn]: 2,
  [LogLevel.Error]: 3,
};

const FLUSH_INTERVAL_MS = 5000;

export const MAX_BATCH_SIZE = 100;

export const MAX_RETRY_COUNT = 2;

// Locally, `log.info("msg", { … })` writes a human-readable console line, and
// util.inspect collapses the structured meta into its message text. In
// deployed runtimes a single JSON line instead keeps the meta one greppable,
// parseable record in whatever log keeps the console (Vercel's runtime log;
// CloudWatch for container stdout). Nothing turns that line into Datadog facets
// today: the Vercel → Datadog log drain did until ISS-12796 deleted it on
// 2026-10-21, and container stdout goes to CloudWatch, not Datadog.

function resolveStructuredConsole(): boolean {
  const flag = process.env.DD_LOGS_JSON;
  if (flag === "1" || flag === "true") {
    return true;
  }
  if (flag === "0" || flag === "false") {
    return false;
  }
  return Boolean(process.env.VERCEL);
}

const STRUCTURED_CONSOLE = resolveStructuredConsole();

export type DatadogLogEntry = {
  message: string;
  level: LogLevel;
  status: LogLevel;
  service: string;
  ddsource: string;
  ddtags: string;
  timestamp: string;
  origin: Origin;
  [key: string]: unknown;
};

const buffer = new BoundedLogBuffer<DatadogLogEntry>(resolveMaxBufferEntries());
let flushTimer: ReturnType<typeof setInterval> | null = null;

let drainInProgress: Promise<void> | null = null;
let retryCount = 0;

let exitFlushAttempted = false;

function startFlushTimer(): void {
  if (flushTimer) {
    return;
  }
  flushTimer = setInterval(() => {
    flushToDatadog();
  }, FLUSH_INTERVAL_MS);

  if (typeof flushTimer === "object" && "unref" in flushTimer) {
    flushTimer.unref();
  }
}

function flushToDatadog(): Promise<void> {
  const target = DD.target;
  if (!target) {
    return Promise.resolve();
  }

  if (drainInProgress) {
    return drainInProgress;
  }
  if (buffer.length === 0) {
    return Promise.resolve();
  }

  const drain = drainBuffer(target).finally(() => {
    drainInProgress = null;
  });
  drainInProgress = drain;
  return drain;
}

async function drainBuffer(target: LogExportTarget): Promise<void> {
  let abandoned = false;
  try {
    while (buffer.length > 0) {
      const keepDraining = await sendNextBatch(target);
      if (!keepDraining) {
        abandoned = true;
        break;
      }
    }
  } catch (error) {
    abandoned = true;
    console.error("[observability] Log drain failed unexpectedly:", error);
  } finally {
    retryCount = 0;
    if (abandoned) {
      buffer.noteCycleAbandoned();
    }

    buffer.reportPending();
  }
}

async function sendNextBatch(target: LogExportTarget): Promise<boolean> {
  const payload = buildIntakePayload(buffer.takeBatch(MAX_BATCH_SIZE));
  if (!payload) {
    return true;
  }
  try {
    const response = await fetch(target.url, {
      method: "POST",
      headers: target.apiKey
        ? { "Content-Type": "application/json", "DD-API-KEY": target.apiKey }
        : { "Content-Type": "application/json" },
      body: payload.body,
      signal: AbortSignal.timeout(10_000),

      redirect: "error",
    });
    return handleIntakeResponse(response, payload.entries);
  } catch (error) {
    return await handleFlushError(error, payload.entries);
  }
}

function handleIntakeResponse(
  response: Response,
  entries: readonly DatadogLogEntry[]
): boolean {
  if (response.ok) {
    retryCount = 0;
    buffer.noteFlushSuccess();
    return true;
  }
  if (isRetryableDatadogStatus(response.status)) {
    throw new DatadogIntakeError(
      TelemetryFlushFailure.ServerError,
      response.status
    );
  }

  buffer.noteFlushFailure(TelemetryFlushFailure.ClientError);
  buffer.recordRejected(entries.length, response.status);
  retryCount = 0;
  return true;
}

async function handleFlushError(
  error: unknown,
  entries: readonly DatadogLogEntry[]
): Promise<boolean> {
  buffer.noteFlushFailure(classifyFlushFailure(error));

  buffer.returnBatch(entries);
  console.error("[observability] Failed to flush logs to Datadog:", error);
  if (retryCount >= MAX_RETRY_COUNT) {
    retryCount = 0;
    return false;
  }
  retryCount++;

  await delay(Math.min(100 * 2 ** retryCount, 10_000));
  return true;
}

function enqueue(entry: DatadogLogEntry): void {
  buffer.push(entry);
  startFlushTimer();
  if (buffer.length >= MAX_BATCH_SIZE) {
    flushToDatadog();
  }
}

function buildEntry(
  level: LogLevel,
  message: string,
  meta?: Record<string, unknown>
): DatadogLogEntry {
  const metaOrigin =
    typeof meta?.origin === "string" &&
    (KNOWN_ORIGINS as readonly string[]).includes(meta.origin)
      ? (meta.origin as Origin)
      : undefined;
  const origin = metaOrigin ?? ORIGIN;
  return {
    ...stampSeverity(level, message, meta),
    service: DD.service,
    ddsource: "nodejs",
    ddtags: `env:${DD.env},version:${DD.version},git_sha:${DD.gitSha}`,
    timestamp: new Date().toISOString(),
    origin,
  };
}

function jsonReplacer(key: string, value: unknown): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  return redactLogValue(key, value);
}

function extractMeta(args: unknown[]): Record<string, unknown> | undefined {
  const firstArg = args[0];
  if (
    args.length === 1 &&
    typeof firstArg === "object" &&
    firstArg !== null &&
    !Array.isArray(firstArg)
  ) {
    return firstArg as Record<string, unknown>;
  }
  if (args.length > 0) {
    return { args };
  }
  return undefined;
}

// meta stays one parseable record (the Vercel log drain parsed it into Datadog
// facets until 2026-10-21); locally keep the readable form.

function writeConsole(
  consoleFn: (...args: unknown[]) => void,
  level: LogLevel,
  message: string,
  args: unknown[],
  meta: Record<string, unknown> | undefined
): void {
  if (STRUCTURED_CONSOLE) {
    try {
      consoleFn(
        JSON.stringify(stampSeverity(level, message, meta), jsonReplacer)
      );
      return;
    } catch {}
  }
  if (args.length > 0) {
    consoleFn(message, ...args);
  } else {
    consoleFn(message);
  }
}

function makeLogFn(
  level: LogLevel,
  consoleFn: (...args: unknown[]) => void
): (message: string, ...args: unknown[]) => void {
  return (message: string, ...args: unknown[]) => {
    // ISS-12265: decided once, before the sinks split, so the console line and
    // the intake entry are kept or dropped together.
    if (!isEmitted(level)) {
      return;
    }

    // the console path (the Vercel Log Drain's, until 2026-10-21) — the same
    // asymmetry that made `origin` get

    const meta = withTraceCorrelation(extractMeta(args));

    writeConsole(consoleFn, level, message, args, meta);

    if (DD.target) {
      enqueue(buildEntry(level, message, meta));
    }
  };
}

if (typeof process !== "undefined" && DD.target) {
  process.on("beforeExit", () => {
    if (exitFlushAttempted) {
      return;
    }
    exitFlushAttempted = true;
    if (buffer.length > 0) {
      flushToDatadog();
    }

    buffer.reportFinal();
  });
}

export const log = {
  debug: makeLogFn("debug", console.debug),
  info: makeLogFn("info", console.info),
  warn: makeLogFn("warn", console.warn),
  error: makeLogFn("error", console.error),

  flush: (): Promise<void> =>
    flushToDatadog().then(() => {
      buffer.reportPending();
    }),
  /**
   * Cumulative telemetry-loss accounting for this process (ISS-7219).
   *
   * Every count sourced from logs is a floor unless the reader can put a number
   * on what never arrived. `cumulativeDropped` is that number for entries that
   * left the pipeline DEFINITIVELY — capacity shed, an intake refusal replay
   * cannot fix, metadata nothing could serialize.
   *
   * It is deliberately NOT a complete account of loss, and reading it as one is
   * the mistake this docstring exists to prevent. Entries still buffered when a
   * drain cycle gave up are not counted here, because a long-running process
   * usually delivers them on the next interval — but a serverless runtime that
   * freezes after `waitUntil(log.flush())` resolves loses them, and this counter
   * would read 0 throughout. `cumulativeAbandonedCycles` is the signal for that
   * window; both are written on the `telemetry.dropped` and
   * `telemetry.undelivered` categories to the console rather than the intake
   * that is failing. The Vercel log drain carried them to Datadog until
   * ISS-12796 deleted it on 2026-10-21.
   */
  droppedStats: (): TelemetryDropStats => buffer.stats(),
};

if (typeof window === "undefined") {
  if (!process.env.DD_SERVICE) {
    console.warn(
      JSON.stringify({
        level: "warn",
        status: "warn",
        event: "telemetry.dd_service_fallback",
        message:
          "observability: DD_SERVICE is not set; logs will be tagged service:cl-unknown. Set DD_SERVICE in your environment.",
      })
    );
  }

  if (DD.version === "unknown") {
    log.warn("telemetry.version_fallback");
  }

  if (DD.gitSha === "unknown") {
    log.warn("telemetry.git_sha_fallback");
  }
}

function withTraceCorrelation(
  meta: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  const traceContext = getTraceContext();
  if (!traceContext) {
    return meta;
  }
  return { ...meta, ...toLogCorrelationFields(traceContext) };
}

const CALLER_STATUS_KEY = "callerStatus";

/**
 * Stamp the fields both sinks must agree on: the message, the severity
 * under Datadog's reserved `status` as well as the legacy `level`, and the
 * sample rate when one below 1 is set.
 *
 * Shared by `buildEntry()` (agentless HTTP intake) and `writeConsole()` (the
 * structured console JSON line) so the two cannot drift — the same
 * two-sink asymmetry the ISS-4659 comment in `makeLogFn()` documents.
 *
 * Spread AFTER the caller's meta, so a caller cannot downgrade the severity
 * Datadog indexes. Unlike `origin`, which `buildEntry()` deliberately lets a
 * caller override with a known origin, severity is never caller-supplied.
 */
function stampSeverity(
  level: LogLevel,
  message: string,
  meta: Record<string, unknown> | undefined
): StampedSeverity {
  const stamped: StampedSeverity = { ...meta, message, level, status: level };
  if (meta && Object.hasOwn(meta, "status")) {
    stamped[CALLER_STATUS_KEY] = meta.status;
  }

  if (DD.sampleRate < 1) {
    stamped[LOG_SAMPLE_RATE_KEY] = DD.sampleRate;
  }
  return stamped;
}

type StampedSeverity = Record<string, unknown> & {
  message: string;
  level: LogLevel;
  status: LogLevel;
};

function classifyFlushFailure(error: unknown): TelemetryFlushFailure {
  if (error instanceof DatadogIntakeError) {
    return error.failure;
  }
  if (isTimeoutError(error)) {
    return TelemetryFlushFailure.Timeout;
  }
  return TelemetryFlushFailure.TransportError;
}

function isTimeoutError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  return Reflect.get(error, "name") === "TimeoutError";
}

type IntakePayload = {
  body: string;
  entries: readonly DatadogLogEntry[];
};

function trySerialize(value: unknown): string | undefined {
  try {
    return JSON.stringify(value, jsonReplacer);
  } catch {
    return undefined;
  }
}

function buildIntakePayload(
  batch: readonly DatadogLogEntry[]
): IntakePayload | undefined {
  const serialized: string[] = [];
  const entries: DatadogLogEntry[] = [];
  for (const entry of batch) {
    const line = trySerialize(entry);
    if (line !== undefined) {
      serialized.push(line);
      entries.push(entry);
    }
  }
  buffer.recordUnserializable(batch.length - entries.length);
  if (serialized.length === 0) {
    return undefined;
  }
  return { body: `[${serialized.join(",")}]`, entries };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function isLogExportOpen(): boolean {
  return DD.target !== undefined;
}

function isEmitted(level: LogLevel): boolean {
  return (
    LOG_LEVEL_SEVERITY[level] >= LOG_LEVEL_SEVERITY[DD.minLevel] &&
    (DD.sampleRate === 1 || Math.random() < DD.sampleRate)
  );
}

function readRawEmitSetting<T>(
  key: string,
  raw: string | undefined,
  schema: z.ZodType<T>,
  fallback: T
): T {
  if (!raw) {
    return fallback;
  }
  const parsed = schema.safeParse(raw);
  if (parsed.success) {
    return parsed.data;
  }
  console.error(
    `[observability] ${key} "${raw}" is not valid — treated as unset`
  );
  return fallback;
}
