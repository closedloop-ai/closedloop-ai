import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, test } from "vitest";
import { z } from "zod";
import {
  acquireInstanceLock,
  type HeldInstanceLock,
  InstanceLockHolderKind,
  InstanceLockOutcome,
  type InstanceLockRecord,
} from "../src/main/lifecycle/cross-process-instance-lock.js";
import { resolveInstanceLockPath } from "../src/main/lifecycle/instance-lock-path.js";
import {
  electronOnlyViolations,
  unreadableMessage,
} from "./helpers/electron-free-graph-walk.js";

const CHILD_FIXTURE = fileURLToPath(
  new URL("./fixtures/instance-lock/instance-lock-child.ts", import.meta.url)
);
const DESKTOP_DIR = fileURLToPath(new URL("..", import.meta.url));
const CHILD_CASE_TIMEOUT_MS = 60_000;
const CONCURRENT_ACQUIRERS = 6;

const childReportSchema = z.object({
  outcome: z.enum([InstanceLockOutcome.Acquired, InstanceLockOutcome.Held]),
  pid: z.number(),
  holder: z
    .object({
      pid: z.number(),
      kind: z.enum([
        InstanceLockHolderKind.Desktop,
        InstanceLockHolderKind.Daemon,
      ]),
      startedAt: z.string(),
      version: z.string(),
    })
    .optional(),
});

type ChildReport = z.infer<typeof childReportSchema>;

let workDir: string;
let lockPath: string;
const heldLocks: HeldInstanceLock[] = [];
const children: ChildProcess[] = [];

beforeEach(() => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), "instance-lock-"));
  lockPath = path.join(workDir, "nested", "instance.lock");
});

afterEach(() => {
  for (const lock of heldLocks.splice(0)) {
    lock.release();
  }
  for (const child of children.splice(0)) {
    child.kill("SIGKILL");
  }
  fs.rmSync(workDir, { recursive: true, force: true });
});

describe("acquireInstanceLock", () => {
  test("the lock path is ~/.closedloop/instance.lock", () => {
    assert.equal(
      resolveInstanceLockPath("/home/someone"),
      path.join("/home/someone", ".closedloop", "instance.lock")
    );
  });

  test("acquires, writes the holder record, and release removes the file", () => {
    const acquisition = acquireInstanceLock({
      kind: InstanceLockHolderKind.Daemon,
      lockPath,
      version: "9.9.9",
      releaseOnExit: false,
    });

    assert.equal(acquisition.outcome, InstanceLockOutcome.Acquired);
    assert.ok(acquisition.outcome === InstanceLockOutcome.Acquired);
    const onDisk = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    assert.equal(onDisk.pid, process.pid);
    assert.equal(onDisk.kind, InstanceLockHolderKind.Daemon);
    assert.equal(onDisk.version, "9.9.9");
    assert.ok(Number.isFinite(Date.parse(onDisk.startedAt)));
    assert.deepEqual(fs.readdirSync(path.dirname(lockPath)), ["instance.lock"]);

    acquisition.lock.release();
    acquisition.lock.release();
    assert.equal(fs.existsSync(lockPath), false);
  });

  test("a live holder is reported by kind and pid, and its lock is left alone", () => {
    const holder = writeRecord({
      pid: process.ppid,
      kind: InstanceLockHolderKind.Desktop,
    });

    const acquisition = acquireInstanceLock({
      kind: InstanceLockHolderKind.Daemon,
      lockPath,
      releaseOnExit: false,
    });

    assert.equal(acquisition.outcome, InstanceLockOutcome.Held);
    assert.ok(acquisition.outcome === InstanceLockOutcome.Held);
    assert.deepEqual(acquisition.holder, holder);
    assert.equal(acquisition.lockPath, lockPath);
    assert.deepEqual(JSON.parse(fs.readFileSync(lockPath, "utf8")), holder);
  });

  test("a lock whose pid is dead is reclaimed", async () => {
    writeRecord({ pid: await deadPid(), kind: InstanceLockHolderKind.Daemon });

    const lock = acquireHeld(InstanceLockHolderKind.Desktop);

    assert.equal(lock.record.pid, process.pid);
    assert.equal(readRecord().kind, InstanceLockHolderKind.Desktop);
  });

  test("a lock written before this boot is reclaimed even if its pid is alive", () => {
    writeRecord({
      pid: process.ppid,
      kind: InstanceLockHolderKind.Daemon,
      startedAt: new Date(
        Date.now() - (os.uptime() + 3600) * 1000
      ).toISOString(),
    });

    acquireHeld(InstanceLockHolderKind.Desktop);

    assert.equal(readRecord().pid, process.pid);
  });

  test("a lock file that is not a valid record is reclaimed", () => {
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    fs.writeFileSync(lockPath, "{not json");

    acquireHeld(InstanceLockHolderKind.Daemon);

    assert.equal(readRecord().pid, process.pid);
  });

  test("release leaves a lock another process has since taken", () => {
    const lock = acquireHeld(InstanceLockHolderKind.Daemon);
    fs.rmSync(lockPath);
    const replacement = writeRecord({
      pid: process.ppid,
      kind: InstanceLockHolderKind.Desktop,
    });

    lock.release();

    assert.deepEqual(readRecord(), replacement);
  });

  test("release leaves another process's lock that landed on the same inode", () => {
    const lock = acquireHeld(InstanceLockHolderKind.Daemon);
    const inode = fs.statSync(lockPath).ino;
    const replacement = writeRecord({
      pid: process.ppid,
      kind: InstanceLockHolderKind.Desktop,
    });
    assert.equal(fs.statSync(lockPath).ino, inode);

    lock.release();

    assert.deepEqual(readRecord(), replacement);
  });

  test("the lock module links without Electron", () => {
    const file = "src/main/lifecycle/cross-process-instance-lock.ts";
    const { violations, unreadable } = electronOnlyViolations(
      new Map([[file, file]])
    );
    assert.deepEqual(unreadable, [], unreadableMessage(unreadable));
    assert.deepEqual(violations, []);
  });
});

describe("acquireInstanceLock across processes", () => {
  test(
    "concurrent acquirers in separate processes: exactly one wins and the rest name it",
    async () => {
      const race = summarizeRace(await raceChildren(CONCURRENT_ACQUIRERS));

      assert.equal(race.winnerPids.length, 1, JSON.stringify(race));
      assert.deepEqual(race.loserOutcomes, new Set([InstanceLockOutcome.Held]));
      assert.deepEqual(
        race.namedHolders,
        new Set([`${InstanceLockHolderKind.Daemon}:${race.winnerPids[0]}`])
      );
      assert.equal(race.lockFilePid, race.winnerPids[0]);
    },
    CHILD_CASE_TIMEOUT_MS
  );

  test(
    "concurrent acquirers reclaiming the same stale lock: exactly one wins",
    async () => {
      writeRecord({
        pid: await deadPid(),
        kind: InstanceLockHolderKind.Desktop,
      });
      const race = summarizeRace(await raceChildren(CONCURRENT_ACQUIRERS));

      assert.equal(race.winnerPids.length, 1, JSON.stringify(race));
      assert.deepEqual(race.loserOutcomes, new Set([InstanceLockOutcome.Held]));
      assert.deepEqual(
        race.namedHolders,
        new Set([`${InstanceLockHolderKind.Daemon}:${race.winnerPids[0]}`])
      );
      assert.equal(race.lockFilePid, race.winnerPids[0]);
    },
    CHILD_CASE_TIMEOUT_MS
  );

  test(
    "SIGTERM releases the lock and the process still dies of the signal",
    async () => {
      const child = await startChild();
      child.send("go");
      const report = await nextReport(child);
      assert.equal(report.outcome, InstanceLockOutcome.Acquired);
      assert.equal(readRecord().pid, child.pid);

      const exited = once(child, "exit");
      child.kill("SIGTERM");
      const [code, signal] = await exited;

      assert.equal(code, null);
      assert.equal(signal, "SIGTERM");
      assert.equal(fs.existsSync(lockPath), false);
    },
    CHILD_CASE_TIMEOUT_MS
  );

  test(
    "a lock left by a SIGKILLed holder is reclaimed by the next process",
    async () => {
      const child = await startChild();
      child.send("go");
      assert.equal(
        (await nextReport(child)).outcome,
        InstanceLockOutcome.Acquired
      );
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
      assert.equal(readRecord().pid, child.pid);

      acquireHeld(InstanceLockHolderKind.Desktop);

      assert.equal(readRecord().pid, process.pid);
    },
    CHILD_CASE_TIMEOUT_MS
  );
});

function acquireHeld(kind: InstanceLockHolderKind): HeldInstanceLock {
  const acquisition = acquireInstanceLock({
    kind,
    lockPath,
    releaseOnExit: false,
  });
  if (acquisition.outcome !== InstanceLockOutcome.Acquired) {
    throw new Error(`expected to acquire, got ${JSON.stringify(acquisition)}`);
  }
  heldLocks.push(acquisition.lock);
  return acquisition.lock;
}

function writeRecord(
  fields: Pick<InstanceLockRecord, "pid" | "kind"> & Partial<InstanceLockRecord>
): InstanceLockRecord {
  const record: InstanceLockRecord = {
    startedAt: new Date().toISOString(),
    version: "0.0.0-test",
    ...fields,
  };
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  fs.writeFileSync(lockPath, JSON.stringify(record));
  return record;
}

function readRecord(): InstanceLockRecord {
  return JSON.parse(fs.readFileSync(lockPath, "utf8"));
}

async function deadPid(): Promise<number> {
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  const exited = once(child, "exit");
  child.on("error", () => undefined);
  await exited;
  if (child.pid === undefined) {
    throw new Error("the short-lived child never got a pid");
  }
  return child.pid;
}

async function startChild(): Promise<ChildProcess> {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", CHILD_FIXTURE, lockPath, InstanceLockHolderKind.Daemon],
    { cwd: DESKTOP_DIR, stdio: ["ignore", "ignore", "pipe", "ipc"] }
  );
  children.push(child);
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) =>
      reject(new Error(`child exited early (${code}): ${stderr}`))
    );
    child.once("message", (message) => {
      if (message === "ready") {
        resolve();
      } else {
        reject(new Error(`unexpected first message ${String(message)}`));
      }
    });
  });
  child.removeAllListeners("exit");
  return child;
}

async function nextReport(child: ChildProcess): Promise<ChildReport> {
  const [message] = await once(child, "message");
  return childReportSchema.parse(message);
}

async function raceChildren(count: number): Promise<ChildReport[]> {
  const racers = await Promise.all(
    Array.from({ length: count }, () => startChild())
  );
  const reports = racers.map((child) => nextReport(child));
  for (const child of racers) {
    child.send("go");
  }
  return Promise.all(reports);
}

function summarizeRace(reports: ChildReport[]) {
  const winnerPids = reports
    .filter((report) => report.outcome === InstanceLockOutcome.Acquired)
    .map((report) => report.pid);
  const losers = reports.filter(
    (report) => report.outcome !== InstanceLockOutcome.Acquired
  );
  return {
    winnerPids,
    loserOutcomes: new Set(losers.map((report) => report.outcome)),
    namedHolders: new Set(
      losers.map((report) => `${report.holder?.kind}:${report.holder?.pid}`)
    ),
    lockFilePid: readRecord().pid,
  };
}
