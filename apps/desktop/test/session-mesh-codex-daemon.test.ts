import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  type CodexDaemon,
  decodeCodexDaemonFrames,
  encodeCodexDaemonFrame,
  openCodexDaemon,
} from "../src/main/session-mesh/session-mesh-codex-daemon.js";

const FAKE = path.resolve("test/support/fake-codex-daemon.cjs");
const open: CodexDaemon[] = [];

afterEach(() => {
  for (const daemon of open.splice(0)) {
    daemon.close();
  }
});

async function connect(
  script: Record<string, unknown>,
  requestTimeoutMs = 2000
) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "mesh-codex-daemon-"));
  const logFile = path.join(directory, "log");
  const daemon = await openCodexDaemon({
    codexPath: FAKE,
    socketPath: "/the/daemon.sock",
    connectTimeoutMs: 5000,
    requestTimeoutMs,
    env: {
      ...process.env,
      FAKE_CODEX_SCRIPT: JSON.stringify(script),
      FAKE_CODEX_LOG: logFile,
    },
  });
  if (daemon) {
    open.push(daemon);
  }
  const requests = () =>
    readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  return { daemon, requests };
}

describe("the Codex daemon client (ISS-14107)", () => {
  it("runs the proxy for the given socket, upgrades, and introduces itself before anything else", async () => {
    const { daemon, requests } = await connect({});
    await daemon?.request("thread/read", {});

    expect(daemon).not.toBeNull();
    expect(requests().slice(0, 4)).toMatchObject([
      { argv: ["app-server", "proxy", "--sock", "/the/daemon.sock"] },
      { upgrade: "GET /rpc HTTP/1.1" },
      { method: "initialize", hasId: true },
      { method: "initialized", hasId: false },
    ]);
  }, 20_000);

  it("returns a request's result, including one larger than a short frame", async () => {
    const big = "x".repeat(3000);
    const { daemon } = await connect({
      "thread/read": { thread: { id: big } },
    });

    expect(
      await daemon?.request("thread/read", {
        threadId: "t",
        includeTurns: false,
      })
    ).toEqual({ thread: { id: big } });
  }, 20_000);

  it("rejects a request the daemon answers with an error", async () => {
    const { daemon } = await connect({
      "turn/start": {
        error: { code: -32_600, message: "thread is not loaded" },
      },
    });

    await expect(daemon?.request("turn/start", {})).rejects.toThrow(
      "thread is not loaded"
    );
  }, 20_000);

  it("rejects a request the daemon never answers, after the stated timeout", async () => {
    const { daemon } = await connect({ "thread/read": { silent: true } }, 300);

    await expect(daemon?.request("thread/read", {})).rejects.toThrow(
      "thread/read timed out"
    );
  }, 20_000);

  it.each([
    ["the proxy exits at once", { exitAtOnce: true }],
    ["the daemon refuses the upgrade", { refuseUpgrade: true }],
    ["the daemon never answers initialize", { initialize: { silent: true } }],
  ])(
    "gives no connection when %s",
    async (_name, script) => {
      const { daemon } = await connect(script, 300);

      expect(daemon).toBeNull();
    },
    20_000
  );

  it("gives no connection when the binary cannot be started", async () => {
    expect(
      await openCodexDaemon({
        codexPath: "/nowhere/codex",
        socketPath: "/the/daemon.sock",
        connectTimeoutMs: 2000,
        requestTimeoutMs: 300,
      })
    ).toBeNull();
  }, 20_000);
});

describe("Codex daemon frames", () => {
  it.each([5, 125, 126, 70_000])(
    "round-trips a %s byte text frame, masked as a client must",
    (size) => {
      const text = "é".repeat(Math.floor(size / 2)).padEnd(size / 2, "a");
      const frame = encodeCodexDaemonFrame(text);

      expect((frame[1] ?? 0) >= 0x80).toBe(true);
      const { frames, remainder } = decodeCodexDaemonFrames(
        Buffer.concat([frame, Buffer.from([0x81])])
      );
      expect(frames.map((decoded) => decoded.payload.toString("utf8"))).toEqual(
        [text]
      );
      expect(remainder).toHaveLength(1);
    }
  );
});
