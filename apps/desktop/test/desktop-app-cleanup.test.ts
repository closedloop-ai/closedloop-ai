import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import type { ElectronApplication, Page } from "@playwright/test";
import { test } from "vitest";
import {
  closeElectronApp,
  launchGuardedElectronApp,
} from "./e2e/helpers/desktop-app";
import { captureProcessGroupId } from "./e2e/helpers/process-group-kill";

type FakeChildProcess = EventEmitter &
  Pick<ChildProcess, "kill"> & {
    exitCode: number | null;
    signalCode: NodeJS.Signals | null;
  };

test("kills a live Electron child after Playwright close resolves", async () => {
  const child = new EventEmitter() as FakeChildProcess;
  child.exitCode = null;
  child.signalCode = null;
  let killSignal: NodeJS.Signals | number | undefined;
  child.kill = (signal) => {
    killSignal = signal;
    child.signalCode = "SIGKILL";
    child.emit("exit", null, "SIGKILL");
    return true;
  };
  const app = { close: async () => {} } as ElectronApplication;

  await closeElectronApp(app, child as ChildProcess, undefined);

  assert.equal(killSignal, "SIGKILL");
});

const STILL_RUNNING = /still running/;

test("rejects when the Electron child outlives the kill wait", async () => {
  const child = new EventEmitter() as FakeChildProcess;
  child.exitCode = null;
  child.signalCode = null;
  child.kill = () => false;
  const app = { close: async () => {} } as ElectronApplication;

  await assert.rejects(
    () => closeElectronApp(app, child as ChildProcess, undefined),
    STILL_RUNNING,
    "teardown resolved over a live process — a partial launch would report success while orphaning it"
  );
});

const DISPOSED_DISPATCHER_MESSAGE =
  "Cannot read properties of undefined (reading '_object')";
const DISPOSED_DISPATCHER = /reading '_object'/;

test("tears down clean when the app exited before teardown ran", async () => {
  const child = new EventEmitter() as FakeChildProcess;
  child.exitCode = null;
  child.signalCode = null;
  let killed = false;
  child.kill = () => {
    killed = true;
    return false;
  };

  let dispatcherDisposed = false;
  let disposedReads = 0;
  const app = {
    close: async () => {},
    process: () => {
      if (dispatcherDisposed) {
        disposedReads += 1;
        throw new TypeError(DISPOSED_DISPATCHER_MESSAGE);
      }
      return child;
    },
    firstWindow: async () => stubFirstWindow(),
  } as unknown as ElectronApplication;

  const launched = await launchGuardedElectronApp({
    args: [],
    launchElectron: async () => app,
  });

  child.exitCode = 0;
  dispatcherDisposed = true;

  assert.throws(() => app.process(), DISPOSED_DISPATCHER);
  const readsBeforeTeardown = disposedReads;

  await launched.cleanup();

  assert.equal(
    disposedReads,
    readsBeforeTeardown,
    "teardown re-read the app handle through app.process() after the dispatcher was disposed"
  );
  assert.equal(
    killed,
    false,
    "teardown SIGKILLed a process it could already see had exited"
  );
});

test("still reports a surviving process when the dispatcher is disposed", async () => {
  const child = new EventEmitter() as FakeChildProcess;
  child.exitCode = null;
  child.signalCode = null;
  let killed = false;
  child.kill = () => {
    killed = true;
    return false;
  };

  let dispatcherDisposed = false;
  const app = {
    close: async () => {},
    process: () => {
      if (dispatcherDisposed) {
        throw new TypeError(DISPOSED_DISPATCHER_MESSAGE);
      }
      return child;
    },
    firstWindow: async () => stubFirstWindow(),
  } as unknown as ElectronApplication;

  const launched = await launchGuardedElectronApp({
    args: [],
    launchElectron: async () => app,
  });

  dispatcherDisposed = true;

  await assert.rejects(
    () => launched.cleanup(),
    STILL_RUNNING,
    "teardown resolved over a live process once the dispatcher was disposed"
  );
  assert.equal(killed, true, "teardown never tried to kill the live process");
});

function stubFirstWindow(): Page {
  return {
    on: () => {},
    waitForLoadState: async () => {},
  } as unknown as Page;
}

const LEADER_SCRIPT = `
const { spawn } = require("node:child_process");
const grandchild = spawn(
  process.execPath,
  ["-e", "setInterval(() => {}, 1000)"],
  { stdio: "inherit" }
);
process.stdout.write(String(grandchild.pid) + "\\n");
setInterval(() => {}, 1000);
`;

const REAP_TIMEOUT_MS = 5000;
const REAP_POLL_MS = 25;

test("teardown reaps the child's whole process group, not just the leader", async () => {
  const leader = spawn(process.execPath, ["-e", LEADER_SCRIPT], {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let grandchildPid: number | undefined;
  try {
    grandchildPid = await readGrandchildPid(leader);
    assert.equal(
      isAlive(grandchildPid),
      true,
      "the fixture's grandchild never started, so reaping it proves nothing"
    );

    await closeElectronApp(
      { close: async () => {} } as ElectronApplication,
      leader,
      captureProcessGroupId(leader)
    );

    assert.equal(
      await waitForReaped(grandchildPid),
      false,
      "teardown killed only the group leader — a helper process survived, holding the pipes Playwright waits on"
    );
  } finally {
    if (grandchildPid) {
      killQuietly(grandchildPid);
    }
    killQuietly(leader.pid);
  }
});

test("teardown reaps a surviving helper after the group leader has exited", async () => {
  const leader = spawn(process.execPath, ["-e", LEADER_SCRIPT], {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let grandchildPid: number | undefined;
  try {
    grandchildPid = await readGrandchildPid(leader);

    const launched = await launchGuardedElectronApp({
      args: [],
      launchElectron: async () =>
        ({
          close: () => new Promise<void>(() => {}),
          process: () => leader,
          firstWindow: async () => stubFirstWindow(),
        }) as unknown as ElectronApplication,
    });

    leader.kill("SIGKILL");
    await once(leader, "exit");

    assert.equal(
      captureProcessGroupId(leader),
      undefined,
      "the leader is still resolvable at teardown, so this fixture does not reproduce the leader-exited case"
    );
    assert.equal(
      isAlive(grandchildPid),
      true,
      "the helper died with its leader, so there is no surviving pipe-holder to reap"
    );

    await launched.cleanup();

    assert.equal(
      await waitForReaped(grandchildPid),
      false,
      "teardown resolved the group from an already-reaped leader and missed it — the helper survived, holding the pipes Playwright waits on"
    );
  } finally {
    if (grandchildPid) {
      killQuietly(grandchildPid);
    }
    killQuietly(leader.pid);
  }
});

function readGrandchildPid(leader: ChildProcess): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    let buffered = "";
    const failUnwritten = (why: string) => {
      reject(
        new Error(
          `fixture leader ${why} before printing its grandchild pid; read ${JSON.stringify(buffered)}`
        )
      );
    };
    leader.once("error", reject);
    leader.once("exit", (code, signal) => {
      failUnwritten(`exited (code=${code}, signal=${signal})`);
    });
    leader.stdout?.once("end", () => {
      failUnwritten("closed stdout");
    });
    leader.stdout?.on("data", (chunk: Buffer) => {
      buffered += chunk.toString("utf8");
      const newline = buffered.indexOf("\n");
      if (newline !== -1) {
        resolve(Number.parseInt(buffered.slice(0, newline), 10));
      }
    });
  });
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForReaped(pid: number): Promise<boolean> {
  const deadline = Date.now() + REAP_TIMEOUT_MS;
  while (isAlive(pid) && Date.now() < deadline) {
    await delay(REAP_POLL_MS);
  }
  return isAlive(pid);
}

function killQuietly(pid: number | undefined): void {
  if (!pid) {
    return;
  }
  try {
    process.kill(pid, "SIGKILL");
  } catch {}
}
