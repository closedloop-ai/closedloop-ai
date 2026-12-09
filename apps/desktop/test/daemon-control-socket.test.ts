import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "vitest";
import {
  DaemonNotRunningError,
  sendDaemonControlRequest,
} from "../src/daemon/daemon-control-client.js";
import {
  DAEMON_CONTROL_MAX_LINE_BYTES,
  DaemonControlCommand,
  DaemonControlError,
  type DaemonControlReply,
  resolveDaemonControlSocketPath,
} from "../src/daemon/daemon-control-protocol.js";
import {
  type DaemonControlHandler,
  startDaemonControlServer,
} from "../src/daemon/daemon-control-server.js";

const dirs: string[] = [];

function dataDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "cldc-"));
  dirs.push(dir);
  return dir;
}

function rawExchange(socketPath: string, payload: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(socketPath, () => socket.write(payload));
    let reply = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      reply += chunk;
    });
    socket.on("close", () => resolve(reply));
    socket.on("error", reject);
  });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("daemon control socket (ISS-13457)", () => {
  test("only the owner can reach it", async () => {
    const dir = dataDir();
    const server = await startDaemonControlServer({
      dataDir: dir,
      handle: () => Promise.reject(new Error("unused")),
    });
    try {
      assert.equal(
        statSync(resolveDaemonControlSocketPath(dir))
          .mode.toString(8)
          .slice(-3),
        "600"
      );
    } finally {
      await server.stop();
    }
  });

  for (const [name, line] of [
    ["not JSON", "{nope"],
    ["an unknown command", JSON.stringify({ command: "exec", argv: ["ls"] })],
    [
      "a command missing its field",
      JSON.stringify({ command: "set-data-sync-level" }),
    ],
    ["a prototype key", '{"__proto__":{"command":"shutdown"}}'],
    ["an empty line", ""],
  ] satisfies [string, string][]) {
    test(`${name} is refused and reaches no handler`, async () => {
      const dir = dataDir();
      let handled = 0;
      const handle: DaemonControlHandler = () => {
        handled += 1;
        return Promise.reject(new Error("unreachable"));
      };
      const server = await startDaemonControlServer({ dataDir: dir, handle });
      try {
        const reply = await rawExchange(server.socketPath, `${line}\n`);
        assert.deepEqual(JSON.parse(reply), {
          ok: false,
          error: DaemonControlError.InvalidRequest,
        });
        assert.equal(handled, 0);
      } finally {
        await server.stop();
      }
    });
  }

  test("an oversized line with no newline is dropped, not buffered", async () => {
    const dir = dataDir();
    const server = await startDaemonControlServer({
      dataDir: dir,
      handle: () => Promise.reject(new Error("unreachable")),
    });
    try {
      const reply = await rawExchange(
        server.socketPath,
        "x".repeat(DAEMON_CONTROL_MAX_LINE_BYTES + 1)
      );
      assert.equal(reply, "");
    } finally {
      await server.stop();
    }
  });

  test("a throwing handler answers command_failed and the server keeps serving", async () => {
    const dir = dataDir();
    const replies: DaemonControlReply[] = [
      { ok: false, error: DaemonControlError.NotSignedIn },
    ];
    const server = await startDaemonControlServer({
      dataDir: dir,
      handle: () => {
        const reply = replies.shift();
        return reply
          ? Promise.resolve(reply)
          : Promise.reject(new Error("boom"));
      },
    });
    try {
      const request = { command: DaemonControlCommand.Status } as const;
      assert.deepEqual(await sendDaemonControlRequest(dir, request), {
        ok: false,
        error: DaemonControlError.NotSignedIn,
      });
      assert.deepEqual(await sendDaemonControlRequest(dir, request), {
        ok: false,
        error: DaemonControlError.CommandFailed,
      });
    } finally {
      await server.stop();
    }
  });

  test("no daemon reads as not running, and a stale socket file does not block a restart", async () => {
    const dir = dataDir();
    await assert.rejects(
      sendDaemonControlRequest(dir, { command: DaemonControlCommand.Status }),
      DaemonNotRunningError
    );

    const first = await startDaemonControlServer({
      dataDir: dir,
      handle: () => Promise.reject(new Error("unused")),
    });
    await first.stop();
    const second = await startDaemonControlServer({
      dataDir: dir,
      handle: () => Promise.reject(new Error("unused")),
    });
    await second.stop();
  });
});
