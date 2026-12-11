import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  acquireInstanceLock,
  describeInstanceLockHolder,
  type HeldInstanceLock,
  InstanceLockHolderKind,
  InstanceLockOutcome,
  type InstanceLockRecord,
  isHolderLive,
  readInstanceLockHolder,
} from "../src/main/lifecycle/cross-process-instance-lock.js";

const ATTEMPTS_EXHAUSTED_RE = /after 100 attempts/;

let workDir: string;
let lockPath: string;
const held: HeldInstanceLock[] = [];

function recordFor(pid: number, startedAt = new Date()): InstanceLockRecord {
  return {
    pid,
    kind: InstanceLockHolderKind.Daemon,
    startedAt: startedAt.toISOString(),
    version: "1.2.3",
  };
}

function errnoError(code: string): Error {
  return Object.assign(new Error(code), { code });
}

function acquire(): ReturnType<typeof acquireInstanceLock> {
  const result = acquireInstanceLock({
    kind: InstanceLockHolderKind.Desktop,
    lockPath,
    version: "9.9.9",
    releaseOnExit: false,
  });
  if (result.outcome === InstanceLockOutcome.Acquired) {
    held.push(result.lock);
  }
  return result;
}

beforeEach(() => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), "instance-lock-stale-"));
  lockPath = path.join(workDir, "instance.lock");
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const lock of held.splice(0)) {
    lock.release();
  }
  fs.chmodSync(workDir, 0o700);
  fs.rmSync(workDir, { recursive: true, force: true });
});

describe("isHolderLive", () => {
  it("treats this process's own pid as not live", () => {
    expect(isHolderLive(recordFor(process.pid))).toBe(false);
  });

  it("treats a record started before this boot as not live", () => {
    const kill = vi.spyOn(process, "kill");
    const beforeBoot = new Date(Date.now() - os.uptime() * 1000 - 120_000);
    expect(isHolderLive(recordFor(process.ppid, beforeBoot))).toBe(false);
    expect(kill).not.toHaveBeenCalled();
  });

  it("probes with signal 0: success is live", () => {
    const kill = vi.spyOn(process, "kill").mockImplementation(() => true);
    expect(isHolderLive(recordFor(424_242))).toBe(true);
    expect(kill).toHaveBeenCalledWith(424_242, 0);
  });

  it("ESRCH is dead, EPERM is live", () => {
    const kill = vi.spyOn(process, "kill");
    kill.mockImplementationOnce(() => {
      throw errnoError("ESRCH");
    });
    expect(isHolderLive(recordFor(424_242))).toBe(false);
    kill.mockImplementationOnce(() => {
      throw errnoError("EPERM");
    });
    expect(isHolderLive(recordFor(424_242))).toBe(true);
  });

  it("an error without a code reads as live (no ESRCH code)", () => {
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("no code");
    });
    expect(isHolderLive(recordFor(424_242))).toBe(true);
  });
});

describe("readInstanceLockHolder", () => {
  it("returns null when there is no lock file", () => {
    expect(readInstanceLockHolder(lockPath)).toBeNull();
  });

  it("returns null for a lock file that is not a valid record", () => {
    fs.writeFileSync(lockPath, "not json");
    expect(readInstanceLockHolder(lockPath)).toBeNull();
    fs.writeFileSync(lockPath, JSON.stringify({ pid: -1 }));
    expect(readInstanceLockHolder(lockPath)).toBeNull();
  });

  it("returns a live holder and drops a dead one", () => {
    const live = recordFor(process.ppid);
    fs.writeFileSync(lockPath, JSON.stringify(live));
    expect(readInstanceLockHolder(lockPath)).toEqual(live);
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw errnoError("ESRCH");
    });
    expect(readInstanceLockHolder(lockPath)).toBeNull();
  });

  it("rethrows an open error other than ENOENT", () => {
    fs.writeFileSync(lockPath, "{}");
    fs.chmodSync(lockPath, 0o000);
    expect(() => readInstanceLockHolder(lockPath)).toThrow(
      expect.objectContaining({ code: "EACCES" })
    );
  });
});

describe("acquireInstanceLock stale paths", () => {
  it("reports a live holder as Held", () => {
    const live = recordFor(process.ppid);
    fs.writeFileSync(lockPath, JSON.stringify(live));
    expect(acquire()).toEqual({
      outcome: InstanceLockOutcome.Held,
      lockPath,
      holder: live,
    });
  });

  it("reclaims an invalid lock file and takes the lock", () => {
    fs.writeFileSync(lockPath, "garbage");
    const result = acquire();
    expect(result.outcome).toBe(InstanceLockOutcome.Acquired);
    expect(JSON.parse(fs.readFileSync(lockPath, "utf8"))).toMatchObject({
      pid: process.pid,
      kind: InstanceLockHolderKind.Desktop,
      version: "9.9.9",
    });
    expect(fs.existsSync(`${lockPath}.reclaim`)).toBe(false);
  });

  it("breaks an abandoned reclaim guard older than 5s, then reclaims", () => {
    fs.writeFileSync(lockPath, "garbage");
    const guard = `${lockPath}.reclaim`;
    fs.mkdirSync(guard);
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(guard, old, old);
    expect(acquire().outcome).toBe(InstanceLockOutcome.Acquired);
    expect(fs.existsSync(guard)).toBe(false);
  });

  it("keeps a fresh reclaim guard and gives up after 100 attempts", () => {
    fs.writeFileSync(lockPath, "garbage");
    const guard = `${lockPath}.reclaim`;
    fs.mkdirSync(guard);
    const future = new Date(Date.now() + 600_000);
    fs.utimesSync(guard, future, future);
    expect(() => acquire()).toThrow(ATTEMPTS_EXHAUSTED_RE);
    expect(fs.existsSync(guard)).toBe(true);
    expect(fs.readFileSync(lockPath, "utf8")).toBe("garbage");
    expect(
      fs.readdirSync(workDir).filter((name) => name.endsWith(".tmp"))
    ).toEqual([]);
  });

  it("propagates an unreadable lock file instead of reclaiming it", () => {
    fs.writeFileSync(lockPath, "{}");
    fs.chmodSync(lockPath, 0o000);
    expect(() => acquire()).toThrow(
      expect.objectContaining({ code: "EACCES" })
    );
  });
});

describe("release", () => {
  it("leaves a lock that another process replaced", () => {
    const result = acquire();
    if (result.outcome !== InstanceLockOutcome.Acquired) {
      throw new Error("expected acquired");
    }
    const other = recordFor(process.ppid);
    fs.rmSync(lockPath);
    fs.writeFileSync(lockPath, JSON.stringify(other));
    result.lock.release();
    expect(JSON.parse(fs.readFileSync(lockPath, "utf8"))).toEqual(other);
  });

  it("is a no-op when the lock file is already gone", () => {
    const result = acquire();
    if (result.outcome !== InstanceLockOutcome.Acquired) {
      throw new Error("expected acquired");
    }
    fs.rmSync(lockPath);
    expect(() => result.lock.release()).not.toThrow();
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it("signal hook defers to another listener, and release detaches it", () => {
    const before = process.listenerCount("SIGHUP");
    const result = acquireInstanceLock({
      kind: InstanceLockHolderKind.Desktop,
      lockPath,
      version: "9.9.9",
    });
    if (result.outcome !== InstanceLockOutcome.Acquired) {
      throw new Error("expected acquired");
    }
    const other = vi.fn();
    process.on("SIGHUP", other);
    const kill = vi.spyOn(process, "kill");
    try {
      process.emit("SIGHUP", "SIGHUP");
      expect(other).toHaveBeenCalledTimes(1);
      expect(kill).not.toHaveBeenCalled();
      expect(fs.existsSync(lockPath)).toBe(true);
    } finally {
      process.off("SIGHUP", other);
      result.lock.release();
    }
    expect(fs.existsSync(lockPath)).toBe(false);
    expect(process.listenerCount("SIGHUP")).toBe(before);
  });
});

describe("describeInstanceLockHolder", () => {
  it("names the kind and pid", () => {
    expect(describeInstanceLockHolder(recordFor(77))).toBe(
      "ClosedLoop daemon is already running (pid 77)."
    );
  });
});
