import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { BUILD_APP_VERSION } from "../../shared/build-info.js";
import { linkExclusive } from "../util/fs-link-exclusive.js";
import { resolveInstanceLockPath } from "./instance-lock-path.js";

export const InstanceLockHolderKind = {
  Desktop: "desktop",
  Daemon: "daemon",
} as const;
export type InstanceLockHolderKind =
  (typeof InstanceLockHolderKind)[keyof typeof InstanceLockHolderKind];

export const InstanceLockOutcome = {
  Acquired: "acquired",
  Held: "held",
} as const;
export type InstanceLockOutcome =
  (typeof InstanceLockOutcome)[keyof typeof InstanceLockOutcome];

const instanceLockRecordSchema = z.object({
  pid: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  kind: z.enum([InstanceLockHolderKind.Desktop, InstanceLockHolderKind.Daemon]),
  startedAt: z.iso.datetime(),
  version: z.string(),
});

export type InstanceLockRecord = z.infer<typeof instanceLockRecordSchema>;

export type HeldInstanceLock = {
  lockPath: string;
  record: InstanceLockRecord;
  release: () => void;
};

export type InstanceLockAcquisition =
  | { outcome: typeof InstanceLockOutcome.Acquired; lock: HeldInstanceLock }
  | {
      outcome: typeof InstanceLockOutcome.Held;
      lockPath: string;
      holder: InstanceLockRecord;
    };

export type AcquireInstanceLockOptions = {
  kind: InstanceLockHolderKind;
  lockPath?: string;
  version?: string;
  releaseOnExit?: boolean;
};

export function acquireInstanceLock(
  options: AcquireInstanceLockOptions
): InstanceLockAcquisition {
  const lockPath = options.lockPath ?? resolveInstanceLockPath();
  fs.mkdirSync(path.dirname(lockPath), { recursive: true, mode: 0o700 });
  const record: InstanceLockRecord = {
    pid: process.pid,
    kind: options.kind,
    startedAt: new Date().toISOString(),
    version: options.version ?? BUILD_APP_VERSION,
  };
  const stagingPath = `${lockPath}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(stagingPath, JSON.stringify(record), {
    flag: "wx",
    mode: 0o600,
  });
  try {
    for (let attempt = 0; attempt < MAX_ACQUIRE_ATTEMPTS; attempt += 1) {
      if (linkExclusive(stagingPath, lockPath)) {
        const lock = createHeldLock(
          lockPath,
          record,
          fs.statSync(stagingPath),
          options.releaseOnExit !== false
        );
        return { outcome: InstanceLockOutcome.Acquired, lock };
      }
      const observed = readLockFile(lockPath);
      if (observed?.record && isHolderLive(observed.record)) {
        return {
          outcome: InstanceLockOutcome.Held,
          lockPath,
          holder: observed.record,
        };
      }
      if (observed) {
        reclaimStaleLock(lockPath, observed);
      }
    }
  } finally {
    fs.rmSync(stagingPath, { force: true });
  }
  throw new Error(
    `Could not acquire the instance lock at ${lockPath} after ${MAX_ACQUIRE_ATTEMPTS} attempts`
  );
}

export function isHolderLive(record: InstanceLockRecord): boolean {
  if (record.pid === process.pid) {
    return false;
  }
  const bootTimeMs = Date.now() - os.uptime() * 1000;
  if (Date.parse(record.startedAt) < bootTimeMs - BOOT_TIME_SLACK_MS) {
    return false;
  }
  try {
    process.kill(record.pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) !== "ESRCH";
  }
}

export function readInstanceLockHolder(
  lockPath: string = resolveInstanceLockPath()
): InstanceLockRecord | null {
  const record = readLockFile(lockPath)?.record;
  return record && isHolderLive(record) ? record : null;
}

export function describeInstanceLockHolder(holder: InstanceLockRecord): string {
  return `ClosedLoop ${holder.kind} is already running (pid ${holder.pid}).`;
}

const MAX_ACQUIRE_ATTEMPTS = 100;
const BOOT_TIME_SLACK_MS = 60_000;
const RECLAIM_GUARD_STALE_MS = 5000;
const RECLAIM_GUARD_BACKOFF_MS = 10;
const RELEASE_SIGNALS: readonly NodeJS.Signals[] = [
  "SIGINT",
  "SIGTERM",
  "SIGHUP",
];

type ObservedLockFile = {
  dev: number;
  ino: number;
  record: InstanceLockRecord | null;
};

function createHeldLock(
  lockPath: string,
  record: InstanceLockRecord,
  owned: fs.Stats,
  releaseOnExit: boolean
): HeldInstanceLock {
  let released = false;
  let detachHooks: () => void = () => undefined;
  const release = () => {
    if (released) {
      return;
    }
    released = true;
    detachHooks();
    unlinkIfOwned(lockPath, owned, record);
  };
  if (releaseOnExit) {
    detachHooks = installReleaseHooks(release);
  }
  return { lockPath, record, release };
}

function installReleaseHooks(release: () => void): () => void {
  const releaseQuietly = () => {
    try {
      release();
    } catch {}
  };
  const signalHandlers = new Map<NodeJS.Signals, () => void>();
  process.once("exit", releaseQuietly);
  for (const signal of RELEASE_SIGNALS) {
    const handler = () => {
      if (process.listenerCount(signal) > 1) {
        return;
      }
      releaseQuietly();
      process.kill(process.pid, signal);
    };
    signalHandlers.set(signal, handler);
    process.on(signal, handler);
  }
  return () => {
    process.off("exit", releaseQuietly);
    for (const [signal, handler] of signalHandlers) {
      process.off(signal, handler);
    }
  };
}

function readLockFile(lockPath: string): ObservedLockFile | null {
  let fd: number;
  try {
    fd = fs.openSync(lockPath, "r");
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return null;
    }
    throw error;
  }
  try {
    const stats = fs.fstatSync(fd);
    return {
      dev: stats.dev,
      ino: stats.ino,
      record: parseRecord(fs.readFileSync(fd, "utf8")),
    };
  } finally {
    fs.closeSync(fd);
  }
}

function parseRecord(text: string): InstanceLockRecord | null {
  try {
    const parsed = instanceLockRecordSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function reclaimStaleLock(lockPath: string, observed: ObservedLockFile): void {
  const guardPath = `${lockPath}.reclaim`;
  if (!tryMkdir(guardPath)) {
    breakAbandonedGuard(guardPath);
    sleepSync(RECLAIM_GUARD_BACKOFF_MS);
    return;
  }
  try {
    const current = readLockFile(lockPath);
    if (
      current &&
      current.dev === observed.dev &&
      current.ino === observed.ino &&
      !(current.record && isHolderLive(current.record))
    ) {
      fs.rmSync(lockPath, { force: true });
    }
  } finally {
    fs.rmSync(guardPath, { recursive: true, force: true });
  }
}

function tryMkdir(dirPath: string): boolean {
  try {
    fs.mkdirSync(dirPath, { mode: 0o700 });
    return true;
  } catch (error) {
    if (errorCode(error) === "EEXIST") {
      return false;
    }
    throw error;
  }
}

function breakAbandonedGuard(guardPath: string): void {
  try {
    const ageMs = Date.now() - fs.statSync(guardPath).mtimeMs;
    if (ageMs > RECLAIM_GUARD_STALE_MS) {
      fs.rmSync(guardPath, { recursive: true, force: true });
    }
  } catch (error) {
    if (errorCode(error) !== "ENOENT") {
      throw error;
    }
  }
}

function unlinkIfOwned(
  lockPath: string,
  owned: fs.Stats,
  record: InstanceLockRecord
): void {
  const current = readLockFile(lockPath);
  if (
    current &&
    current.dev === owned.dev &&
    current.ino === owned.ino &&
    current.record?.pid === record.pid &&
    current.record.startedAt === record.startedAt
  ) {
    try {
      fs.unlinkSync(lockPath);
    } catch (error) {
      if (errorCode(error) !== "ENOENT") {
        throw error;
      }
    }
  }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function errorCode(error: unknown): string | undefined {
  if (error instanceof Error && "code" in error) {
    const code = Reflect.get(error, "code");
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}
