const SQLSTATE_FORMAT_REGEX = /^[0-9A-Z]{5}$/;

export const TRANSIENT_ERROR_CODES = new Set<string>([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EHOSTUNREACH",
]);

const DEFAULT_BASE_DELAY_MS = 100;
const MAX_DELAY_MS = 2000;

const ERROR_MESSAGE_MAX_LENGTH = 120;

function classifySingleError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }

  const rawCode = (err as Error & { code?: unknown }).code;
  const code = typeof rawCode === "string" ? rawCode : undefined;

  if (code !== undefined) {
    if (TRANSIENT_ERROR_CODES.has(code)) {
      return true;
    }

    if (SQLSTATE_FORMAT_REGEX.test(code)) {
      if (code.startsWith("08")) {
        return true;
      }
      if (code === "57P01" || code === "57P02" || code === "57P03") {
        return true;
      }
      return false;
    }
  }

  const msg = err.message.toLowerCase();
  return (
    msg.includes("connection terminated") ||
    msg.includes("server closed the connection") ||
    msg.includes("connection reset") ||
    msg.includes("read econnreset") ||
    msg.includes("socket hang up")
  );
}

export function isTransientConnectionError(err: unknown): boolean {
  if (classifySingleError(err)) {
    return true;
  }

  if (err === null || typeof err !== "object") {
    return false;
  }
  const cause = (err as { cause?: unknown }).cause;
  return cause !== undefined && classifySingleError(cause);
}

export function backoffMs(
  attempt: number,
  baseMs: number = DEFAULT_BASE_DELAY_MS,
  maxMs: number = MAX_DELAY_MS
): number {
  return Math.min(baseMs * 2 ** (attempt - 1), maxMs);
}

function errorCodeFragment(err: unknown): string {
  if (
    err instanceof Error &&
    typeof (err as Error & { code?: unknown }).code === "string"
  ) {
    return ` [${(err as Error & { code: string }).code}]`;
  }
  return "";
}

function errorMessageTruncated(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.slice(0, ERROR_MESSAGE_MAX_LENGTH);
}

const DEFAULT_RETRY_OPERATION = "Registry upsert";

export function formatRetryAttemptLine(input: {
  attempt: number;
  totalAttempts: number;
  err: unknown;
  operation?: string;
}): string {
  const operation = input.operation ?? DEFAULT_RETRY_OPERATION;
  return `↪ ${operation} attempt ${input.attempt}/${input.totalAttempts} failed (transient), retrying:${errorCodeFragment(input.err)} ${errorMessageTruncated(input.err)}`;
}

export function formatRetryExhaustedLine(input: {
  totalAttempts: number;
  err: unknown;
  operation?: string;
}): string {
  const operation = input.operation ?? DEFAULT_RETRY_OPERATION;
  return `❌ ${operation} exhausted ${input.totalAttempts} attempts, last error:${errorCodeFragment(input.err)} ${errorMessageTruncated(input.err)}`;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export function applyJitter(delayMs: number, random: () => number): number {
  const half = delayMs / 2;
  return Math.floor(half + random() * half);
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  isTransient: (e: unknown) => boolean,
  opts: {
    attempts: number;
    sleep?: (ms: number) => Promise<void>;
    baseDelayMs?: number;
    maxDelayMs?: number;
    jitter?: boolean;
    random?: () => number;
    operation?: string;
    onAttempts?: (attempt: number) => void;
  }
): Promise<T> {
  const sleep = opts.sleep ?? defaultSleep;
  const baseDelayMs = opts.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs = opts.maxDelayMs ?? MAX_DELAY_MS;
  const random = opts.random ?? Math.random;
  const operation = opts.operation ?? DEFAULT_RETRY_OPERATION;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= opts.attempts; attempt++) {
    reportAttempt(opts.onAttempts, attempt);
    try {
      const result = await fn();
      if (attempt > 1) {
        console.log(
          `↪ ${operation} succeeded on attempt ${attempt}/${opts.attempts}`
        );
      }
      return result;
    } catch (err) {
      lastErr = err;

      if (!isTransient(err)) {
        throw err;
      }

      if (attempt === opts.attempts) {
        console.error(
          formatRetryExhaustedLine({
            totalAttempts: opts.attempts,
            err,
            operation,
          })
        );
        throw lastErr;
      }

      console.log(
        formatRetryAttemptLine({
          attempt,
          totalAttempts: opts.attempts,
          err,
          operation,
        })
      );
      const delay = backoffMs(attempt, baseDelayMs, maxDelayMs);
      await sleep(opts.jitter ? applyJitter(delay, random) : delay);
    }
  }

  throw lastErr;
}

const PRISMA_UNREACHABLE_CODE_PATTERN = /\bP1001\b/;

const PRISMA_ADVISORY_LOCK_PATTERN = /acquire a postgres advisory lock/i;

function readSubprocessField(err: Error, field: "stdout" | "stderr"): string {
  const value = (err as Error & Record<string, unknown>)[field];
  return typeof value === "string" ? value : "";
}

export function subprocessErrorOutput(err: unknown): string {
  if (err instanceof Error) {
    const stderr = readSubprocessField(err, "stderr");
    const stdout = readSubprocessField(err, "stdout");
    return [stderr, stdout, err.message].join("\n");
  }
  return typeof err === "string" ? err : "";
}

export function isPrismaUnreachableError(err: unknown): boolean {
  return PRISMA_UNREACHABLE_CODE_PATTERN.test(subprocessErrorOutput(err));
}

export function isPrismaAdvisoryLockError(err: unknown): boolean {
  return PRISMA_ADVISORY_LOCK_PATTERN.test(subprocessErrorOutput(err));
}

export function isTransientMigrateDeployError(err: unknown): boolean {
  return (
    isTransientConnectionError(err) ||
    isPrismaUnreachableError(err) ||
    isPrismaAdvisoryLockError(err)
  );
}

export const MIGRATE_DEPLOY_RETRY = {
  attempts: 8,
  baseDelayMs: 500,
  maxDelayMs: 15_000,
  jitter: true,
  operation: "Migrate deploy",
} as const;

function reportAttempt(
  onAttempts: ((attempt: number) => void) | undefined,
  attempt: number
): void {
  if (!onAttempts) {
    return;
  }
  try {
    onAttempts(attempt);
  } catch {}
}

export function subprocessCapturedOutput(err: unknown): string {
  if (!(err instanceof Error)) {
    return "";
  }
  return [
    readSubprocessField(err, "stderr"),
    readSubprocessField(err, "stdout"),
  ]
    .filter((stream) => stream.length > 0)
    .join("\n");
}
