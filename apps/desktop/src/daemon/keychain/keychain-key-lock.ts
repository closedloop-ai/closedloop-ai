import fs from "node:fs";
import path from "node:path";
import {
  KeychainUnavailableError,
  KeychainUnavailableReason,
} from "./keychain-errors.js";

export const KEYCHAIN_KEY_LOCK_FILE_NAME = "keychain-key.lock";

export const KEYCHAIN_KEY_LOCK_WAIT_MS = 10_000;

export const KEYCHAIN_KEY_LOCK_STALE_MS = 30_000;

const RETRY_MS = 25;
const LOCK_FILE_MODE = 0o600;
const DATA_DIR_MODE = 0o700;

export type KeychainKeyLockOptions = {
  waitMs?: number;
  staleMs?: number;
  now?: () => number;
};

export function withKeychainKeyLock<T>(
  lockPath: string,
  create: () => T,
  options: KeychainKeyLockOptions = {}
): T {
  const now = options.now ?? Date.now;
  const deadline = now() + (options.waitMs ?? KEYCHAIN_KEY_LOCK_WAIT_MS);
  const staleMs = options.staleMs ?? KEYCHAIN_KEY_LOCK_STALE_MS;
  fs.mkdirSync(path.dirname(lockPath), {
    recursive: true,
    mode: DATA_DIR_MODE,
  });
  while (!tryCreateLock(lockPath)) {
    if (isLockStale(lockPath, staleMs, now())) {
      fs.rmSync(lockPath, { force: true });
      continue;
    }
    if (now() >= deadline) {
      throw new KeychainUnavailableError(
        KeychainUnavailableReason.ServiceUnavailable,
        `key creation lock still held: ${lockPath}`
      );
    }
    sleepSync(RETRY_MS);
  }
  try {
    return create();
  } finally {
    fs.rmSync(lockPath, { force: true });
  }
}

function tryCreateLock(lockPath: string): boolean {
  let descriptor: number;
  try {
    descriptor = fs.openSync(lockPath, "wx", LOCK_FILE_MODE);
  } catch (error) {
    if (errorCode(error) === "EEXIST") {
      return false;
    }
    throw error;
  }
  try {
    fs.writeSync(descriptor, String(process.pid));
  } finally {
    fs.closeSync(descriptor);
  }
  return true;
}

function isLockStale(
  lockPath: string,
  staleMs: number,
  nowMs: number
): boolean {
  let contents: string;
  let modifiedMs: number;
  try {
    contents = fs.readFileSync(lockPath, "utf8");
    modifiedMs = fs.statSync(lockPath).mtimeMs;
  } catch {
    return false;
  }
  if (nowMs - modifiedMs > staleMs) {
    return true;
  }
  const pid = Number(contents);
  return Number.isSafeInteger(pid) && pid > 0 && !isProcessLive(pid);
}

function isProcessLive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) !== "ESRCH";
  }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function errorCode(error: unknown): string | undefined {
  return error instanceof Error && "code" in error
    ? String(error.code)
    : undefined;
}
