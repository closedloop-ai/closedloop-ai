import { log } from "../log";
import { redactTraceGatewaySessionId } from "../redact-correlation";
import { truncateUtf8 } from "../truncate-utf8";
import type { DesktopTelemetryEvent, TelemetryDiagnostics } from "./schema";
import { desktopTelemetryEventSchema } from "./schema";
import { TelemetryCategory, TelemetrySeverity } from "./telemetry-category";

const LOG_TAIL_MAX_BYTES = 4096;
const LOOP_PERF_COMMAND_MAX_BYTES = 64;
const LOOP_PERF_PARSE_FAILURE_RAW_BYTES_MAX_BYTES = 1024;

const CREDENTIAL_PATTERNS = [
  "sk_",
  "sk-",
  "token=",
  "password=",
  "authorization:",
  "bearer ",
  "api_key=",
  "secret=",
];

const SAFE_CATEGORY_RE = /^[a-zA-Z0-9._]{1,64}$/;

// biome-ignore lint/complexity/useRegexLiterals: Control characters (\u001b, \u009b) required for ANSI stripping
const ANSI_RE = new RegExp(
  String.raw`[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]`,
  "g"
);
// biome-ignore lint/complexity/useRegexLiterals: Control character ranges are built from escapes for loopPerf control stripping
const CONTROL_CHARS_RE = new RegExp(
  String.raw`[\u0000-\u001f\u007f-\u009f]`,
  "g"
);
const CREDENTIAL_RE =
  /(?:["']?\b(?:authorization|password|(?:[a-z0-9]+[_-])*token|(?:[a-z0-9]+[_-])*api[_-]?key|(?:[a-z0-9]+[_-])*secret)\b["']?\s*(?::|=|\s+)\s*["']?\S+|\bbearer\s+\S+|\bsk[-_][a-z0-9]+|\bgh[pousr]_[a-z0-9_]+|\bxox[abprs]-[a-z0-9-]+)/i;

const SAFE_ENV_KEYS = new Set(["NODE_ENV"]);
const SAFE_ENV_PREFIXES = ["CLAUDE_CODE_USE_"];

const HOME_ROOTED_PATH_RE =
  /(?:\/(?:Users|home)\/[^/\s"']+|\/root|[A-Za-z]:[\\/]Users[\\/][^\\/\s"']+)([\\/][^\s"']*)?/g;

function redactHomeRootedPaths(value: string): string {
  return value.replace(
    HOME_ROOTED_PATH_RE,
    (_match, tail: string | undefined) => (tail ? `~${tail}` : "~")
  );
}

function sanitizeTextTail(value: string): string {
  const bounded = truncateUtf8(value, LOG_TAIL_MAX_BYTES);
  const stripped = bounded.replaceAll(ANSI_RE, "");
  const lines = stripped.split("\n");
  const filtered = lines.filter((line: string) => {
    const scanned =
      line.length > LOG_TAIL_MAX_BYTES
        ? line.slice(0, LOG_TAIL_MAX_BYTES)
        : line;
    const lower = scanned.toLowerCase();
    const matchesSubstring = CREDENTIAL_PATTERNS.some((pattern) =>
      lower.includes(pattern.toLowerCase())
    );
    return !(matchesSubstring || CREDENTIAL_RE.test(scanned));
  });
  const joined = filtered.join("\n");
  return truncateUtf8(joined, LOG_TAIL_MAX_BYTES);
}

function sanitizeLoopPerfText(value: string, maxBytes: number): string {
  const stripped = value
    .replaceAll(ANSI_RE, "")
    .replaceAll(CONTROL_CHARS_RE, "");
  const sanitized = CREDENTIAL_RE.test(stripped) ? "[redacted]" : stripped;
  return truncateUtf8(sanitized, maxBytes);
}

function sanitizeLoopPerfDiagnostics(
  loopPerf: NonNullable<TelemetryDiagnostics["loopPerf"]>
): NonNullable<TelemetryDiagnostics["loopPerf"]> {
  const sanitizedLoopPerf = { ...loopPerf };

  if (typeof sanitizedLoopPerf.command === "string") {
    sanitizedLoopPerf.command = sanitizeLoopPerfText(
      sanitizedLoopPerf.command,
      LOOP_PERF_COMMAND_MAX_BYTES
    );
  }

  if (typeof sanitizedLoopPerf.rawBytes === "string") {
    sanitizedLoopPerf.rawBytes = sanitizeLoopPerfText(
      sanitizedLoopPerf.rawBytes,
      LOOP_PERF_PARSE_FAILURE_RAW_BYTES_MAX_BYTES
    );
  }

  return sanitizedLoopPerf;
}

function sanitizeDecisionTableVerificationDiagnostics(
  verification: NonNullable<TelemetryDiagnostics["decisionTableVerification"]>
): NonNullable<TelemetryDiagnostics["decisionTableVerification"]> {
  const sanitized = { ...verification };

  if (typeof sanitized.telemetryFilePath === "string") {
    sanitized.telemetryFilePath = redactHomeRootedPaths(
      sanitized.telemetryFilePath
    );
  }
  if (
    sanitized.telemetryStatus === "reported" &&
    typeof sanitized.workdir === "string"
  ) {
    sanitized.workdir = redactHomeRootedPaths(sanitized.workdir);
    sanitized.decisionTablePath = redactHomeRootedPaths(
      sanitized.decisionTablePath
    );
  }
  if (
    sanitized.telemetryStatus === "missing" &&
    typeof sanitized.readError === "string"
  ) {
    sanitized.readError = redactHomeRootedPaths(sanitized.readError);
  }

  return sanitized;
}

function sanitizeLifecycleErrorText(value: string): string {
  return sanitizeTextTail(redactHomeRootedPaths(value));
}

function withSanitizedLifecycleError<T extends { error?: string }>(
  branch: T | undefined
): T | undefined {
  if (typeof branch?.error !== "string") {
    return branch;
  }
  return { ...branch, error: sanitizeLifecycleErrorText(branch.error) };
}

export function sanitizeDesktopTelemetryDiagnostics(
  diagnostics: TelemetryDiagnostics | undefined
): TelemetryDiagnostics | undefined {
  if (diagnostics === undefined) {
    return undefined;
  }

  const sanitized: TelemetryDiagnostics = { ...diagnostics };

  if (typeof sanitized.logTail === "string") {
    sanitized.logTail = sanitizeTextTail(sanitized.logTail);
  }

  if (typeof sanitized.stderrTail === "string") {
    sanitized.stderrTail = sanitizeTextTail(sanitized.stderrTail);
  }

  if (typeof sanitized.rendererHealth?.detail === "string") {
    sanitized.rendererHealth = {
      ...sanitized.rendererHealth,
      detail: sanitizeTextTail(sanitized.rendererHealth.detail),
    };
  }

  sanitized.desktopUpdate = withSanitizedLifecycleError(
    sanitized.desktopUpdate
  );
  sanitized.desktopShutdown = withSanitizedLifecycleError(
    sanitized.desktopShutdown
  );

  if (typeof sanitized.pluginUpdate?.stderrTail === "string") {
    sanitized.pluginUpdate = {
      ...sanitized.pluginUpdate,
      stderrTail: sanitizeTextTail(sanitized.pluginUpdate.stderrTail),
    };
  }

  if (sanitized.spawnMeta?.envSnapshot) {
    const filtered: Record<string, string> = {};
    for (const [key, value] of Object.entries(
      sanitized.spawnMeta.envSnapshot
    )) {
      if (
        SAFE_ENV_KEYS.has(key) ||
        SAFE_ENV_PREFIXES.some((p) => key.startsWith(p))
      ) {
        filtered[key] = value;
      }
    }
    sanitized.spawnMeta = { ...sanitized.spawnMeta, envSnapshot: filtered };
  }

  if (sanitized.outboundNetwork) {
    const outboundNetwork = sanitized.outboundNetwork;
    sanitized.outboundNetwork = {
      surface: outboundNetwork.surface,
      decision: outboundNetwork.decision,
      reason: outboundNetwork.reason,
      destinationClass: outboundNetwork.destinationClass,
      ...(outboundNetwork.protocol !== undefined && {
        protocol: outboundNetwork.protocol,
      }),
      ...(outboundNetwork.hostname !== undefined && {
        hostname: outboundNetwork.hostname,
      }),
      ...(outboundNetwork.port !== undefined && { port: outboundNetwork.port }),
      ...(outboundNetwork.statusCode !== undefined && {
        statusCode: outboundNetwork.statusCode,
      }),
    };
  }

  if (sanitized.loopPerf) {
    sanitized.loopPerf = sanitizeLoopPerfDiagnostics(sanitized.loopPerf);
  }

  if (sanitized.decisionTableVerification) {
    sanitized.decisionTableVerification =
      sanitizeDecisionTableVerificationDiagnostics(
        sanitized.decisionTableVerification
      );
  }

  return sanitized;
}

function logAtSeverity(severity: string, json: string): void {
  if (severity === TelemetrySeverity.Error) {
    log.error(json);
  } else if (severity === TelemetrySeverity.Warn) {
    log.warn(json);
  } else {
    log.info(json);
  }
}

type SafeZodIssue = {
  path: PropertyKey[];
  code: string;
  expected?: unknown;
};

export function buildValidationFailedPayload(
  rawCategory: unknown,
  issues: SafeZodIssue[]
): Record<string, unknown> {
  const safeIssues = issues.map((issue) => ({
    path: issue.path,
    code: issue.code,
    expected:
      "expected" in issue
        ? (issue as { expected: unknown }).expected
        : undefined,
  }));

  const categoryStr =
    typeof rawCategory === "string" && SAFE_CATEGORY_RE.test(rawCategory)
      ? rawCategory
      : undefined;

  const payload: Record<string, unknown> = {
    schemaVersion: "1",
    category: TelemetryCategory.TelemetryValidationFailed,
    severity: TelemetrySeverity.Warn,
    timestamp: new Date().toISOString(),
    issues: safeIssues,
  };

  if (categoryStr !== undefined) {
    payload.failedCategory = categoryStr;
  }

  return payload;
}

export function buildDesktopTelemetryPayload(
  rawEvent: unknown
): Record<string, unknown> {
  const parseResult = desktopTelemetryEventSchema.safeParse(rawEvent);
  if (!parseResult.success) {
    const rawCategory =
      rawEvent !== null &&
      typeof rawEvent === "object" &&
      "category" in rawEvent
        ? (rawEvent as { category: unknown }).category
        : undefined;
    return buildValidationFailedPayload(rawCategory, parseResult.error.issues);
  }

  const event: DesktopTelemetryEvent = parseResult.data;
  const sanitizedDiagnostics = sanitizeDesktopTelemetryDiagnostics(
    event.diagnostics
  );

  return {
    schemaVersion: event.schemaVersion,
    category: event.category,
    severity: event.severity,
    timestamp: event.timestamp,
    trace: redactTraceGatewaySessionId(event.trace),
    ...(sanitizedDiagnostics !== undefined && {
      diagnostics: sanitizedDiagnostics,
    }),
    ...(event.message !== undefined && { message: event.message }),
    ...(event.errorClass !== undefined && { errorClass: event.errorClass }),
  };
}

export function emitDesktopTelemetryEvent(rawEvent: unknown): void {
  const payload = buildDesktopTelemetryPayload(rawEvent);
  const severity =
    typeof payload.severity === "string"
      ? payload.severity
      : TelemetrySeverity.Info;
  logAtSeverity(severity, JSON.stringify(payload));
}
