import { findDbHostExitError } from "./db-host-exit-error.js";

export const DB_HOST_EXITED_SIGNATURE = "db-host exited";

export const TRANSIENT_DB_HOST_ERROR_SIGNATURES = [
  DB_HOST_EXITED_SIGNATURE,
  "db-host is not running",
  "db-host is closed",
] as const;

export function isTransientDbHostErrorMessage(
  message: string | null | undefined
): boolean {
  if (!message) {
    return false;
  }
  const haystack = message.toLowerCase();
  return TRANSIENT_DB_HOST_ERROR_SIGNATURES.some((signature) =>
    haystack.includes(signature)
  );
}

export function extractDbHostErrorMessage(error: unknown): string | null {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  return null;
}

export function isTransientDbHostError(error: unknown): boolean {
  const exit = findDbHostExitError(error);
  if (exit) {
    return exit.restartScheduled;
  }
  return isTransientDbHostErrorMessage(extractDbHostErrorMessage(error));
}

export const STORE_OPEN_TIMEOUT_SIGNATURE = "store thread did not open within";

export const STORE_OPEN_TIMEOUT_EXIT_CODE = 124;

export function isStoreOpenTimeoutError(error: unknown): boolean {
  if (findDbHostExitError(error)?.exitCode === STORE_OPEN_TIMEOUT_EXIT_CODE) {
    return true;
  }
  const message = extractDbHostErrorMessage(error);
  if (!message) {
    return false;
  }
  return message.toLowerCase().includes(STORE_OPEN_TIMEOUT_SIGNATURE);
}

export const STORE_OPEN_RETRY_BACKOFF_MS: readonly number[] = [30_000, 120_000];
