import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { constants } from "node:os";
import { fileURLToPath } from "node:url";
import { afterEach, describe, test } from "vitest";
import { forkElectronUtilityProcess } from "../src/main/utility-process/electron-utility-process-fork.js";
import {
  installNodeParentPortShim,
  type ParentPortShimTarget,
} from "../src/main/utility-process/node-parent-port-shim.js";
import type { NodeUtilityProcess } from "../src/main/utility-process/node-utility-process-fork.js";
import {
  forkSourceWorker,
  installFakeElectron,
  uninstallFakeElectron,
} from "./helpers/node-utility-process-test-fork.js";

const ECHO_WORKER = fileURLToPath(
  new URL(
    "./fixtures/utility-process/structured-clone-echo-worker.ts",
    import.meta.url
  )
);
const CHILD_TIMEOUT_MS = 30_000;
const REQUIRES_ELECTRON = /requires the Electron main process/;

const children: NodeUtilityProcess[] = [];

afterEach(() => {
  for (const child of children.splice(0)) {
    child.kill();
  }
  uninstallFakeElectron();
});

function forkEcho(): NodeUtilityProcess {
  const child = forkSourceWorker(ECHO_WORKER, [], {
    serviceName: "echo",
    stdio: ["ignore", "ignore", "pipe"],
  });
  children.push(child);
  return child;
}

async function nextMessage(child: NodeUtilityProcess): Promise<unknown> {
  const [message] = await once(child, "message");
  return message;
}

describe("forkNodeUtilityProcess + the parentPort shim", () => {
  test(
    "a Map, a Date and a Uint8Array cross both directions as structured clones",
    async () => {
      const child = forkEcho();
      const payload = {
        map: new Map<string, number>([["a", 1]]),
        when: new Date(Date.UTC(2026, 9, 30)),
        bytes: new Uint8Array([1, 2, 255]),
      };
      child.postMessage(payload);

      const reply = await nextMessage(child);

      assert.deepEqual(reply, {
        received: payload,
        portsLength: 0,
        arrivedAs: {
          map: "[object Map]",
          when: "[object Date]",
          bytes: "[object Uint8Array]",
        },
      });
    },
    CHILD_TIMEOUT_MS
  );

  test("a payload that cannot be cloned throws synchronously, as Electron's postMessage does", () => {
    const child = forkEcho();
    assert.throws(() => child.postMessage({ fn: () => 1 }));
  });

  test(
    "a signal death reports the signal number as the exit code",
    async () => {
      const child = forkEcho();
      await once(child, "spawn");
      const exited = once(child, "exit");

      assert.equal(child.kill(), true);

      assert.deepEqual(await exited, [constants.signals.SIGTERM]);
    },
    CHILD_TIMEOUT_MS
  );

  test("pipes stderr when asked, and leaves stdout ignored", () => {
    const child = forkEcho();
    assert.notEqual(child.stderr, null);
    assert.equal(child.stdout, null);
  });
});

describe("installNodeParentPortShim", () => {
  test("wraps each message as { data, ports } and posts over process.send", () => {
    const target = new FakeIpcProcess();

    assert.equal(installNodeParentPortShim(target), true);
    const port = parentPortOf(target);
    const seen: unknown[] = [];
    port.on("message", (event: unknown) => seen.push(event));
    target.emit("message", { hello: 1 });
    port.postMessage({ reply: 2 });

    assert.deepEqual(seen, [{ data: { hello: 1 }, ports: [] }]);
    assert.deepEqual(target.sent, [{ reply: 2 }]);
  });

  test("exits when the parent disconnects", () => {
    const target = new FakeIpcProcess();
    installNodeParentPortShim(target);

    target.emit("disconnect");

    assert.deepEqual(target.exitCodes, [0]);
  });

  test("leaves an existing parentPort (Electron's) untouched", () => {
    const target = new FakeIpcProcess();
    const electronPort = { postMessage: () => undefined };
    Reflect.set(target, "parentPort", electronPort);

    assert.equal(installNodeParentPortShim(target), false);
    assert.equal(Reflect.get(target, "parentPort"), electronPort);
    assert.equal(target.listenerCount("message"), 0);
  });

  test("installs nothing in a process with no IPC channel", () => {
    const target = new FakeIpcProcess();
    target.send = undefined;

    assert.equal(installNodeParentPortShim(target), false);
    assert.equal(Reflect.get(target, "parentPort"), undefined);
  });
});

describe("forkElectronUtilityProcess (the runners' default)", () => {
  test("delegates to Electron's utilityProcess.fork with the arguments unchanged", () => {
    const calls: unknown[][] = [];
    const forked = { kind: "utility-process" };
    installFakeElectron({
      fork: (...args: unknown[]) => {
        calls.push(args);
        return forked;
      },
    });

    const result = forkElectronUtilityProcess("/w/x.js", ["a"], {
      serviceName: "svc",
      stdio: ["ignore", "ignore", "pipe"],
    });

    assert.equal(result, forked);
    assert.deepEqual(calls, [
      [
        "/w/x.js",
        ["a"],
        { serviceName: "svc", stdio: ["ignore", "ignore", "pipe"] },
      ],
    ]);
  });

  test("outside Electron it throws instead of forking", () => {
    assert.throws(
      () => forkElectronUtilityProcess("/w/x.js", [], { serviceName: "svc" }),
      REQUIRES_ELECTRON
    );
  });
});

class FakeIpcProcess extends EventEmitter implements ParentPortShimTarget {
  readonly sent: unknown[] = [];
  readonly exitCodes: (number | undefined)[] = [];
  send: ParentPortShimTarget["send"] = (message) => {
    this.sent.push(message);
    return true;
  };

  exit(code?: number): void {
    this.exitCodes.push(code);
  }
}

function parentPortOf(target: object): {
  on(event: "message", listener: (event: unknown) => void): unknown;
  postMessage(message: unknown): void;
} {
  const port: unknown = Reflect.get(target, "parentPort");
  if (!(port instanceof EventEmitter && "postMessage" in port)) {
    throw new Error("the shim installed no parentPort");
  }
  return port as {
    on(event: "message", listener: (event: unknown) => void): unknown;
    postMessage(message: unknown): void;
  };
}
