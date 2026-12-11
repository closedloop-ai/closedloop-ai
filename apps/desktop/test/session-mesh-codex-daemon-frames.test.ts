import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const spawnMock = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: spawnMock };
});

const { ChildProcess } = await import("node:child_process");
const { decodeCodexDaemonFrames, encodeCodexDaemonFrame, openCodexDaemon } =
  await import("../src/main/session-mesh/session-mesh-codex-daemon.js");

const KEY_HEADER_RE = /Sec-WebSocket-Key: (.+)/;
const ACCEPT_SUFFIX = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const OPCODE_TEXT = 0x1;
const OPCODE_BINARY = 0x2;
const OPCODE_CLOSE = 0x8;
const OPCODE_PING = 0x9;
const OPCODE_PONG = 0xa;

type ClientFrame = { opcode: number; payload: Buffer };

class FakeProxy {
  readonly child = new ChildProcess();
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly frames: ClientFrame[] = [];
  killed = 0;
  private received = Buffer.alloc(0);
  private upgradeRequest: string | null = null;

  constructor() {
    this.child.stdin = this.stdin;
    this.child.stdout = this.stdout;
    this.child.kill = () => {
      this.killed += 1;
      return true;
    };
    this.stdin.on("data", (chunk: Buffer) => this.take(chunk));
  }

  acceptKey(): string {
    const key = KEY_HEADER_RE.exec(this.upgradeRequest ?? "")?.[1]?.trim();
    return createHash("sha1").update(`${key}${ACCEPT_SUFFIX}`).digest("base64");
  }

  upgradeAnswer(): string {
    return `HTTP/1.1 101 Switching Protocols\r\nSec-WebSocket-Accept: ${this.acceptKey()}\r\n\r\n`;
  }

  send(payload: string | Buffer, opcode = OPCODE_TEXT, fin = true): void {
    const body = Buffer.from(payload);
    this.stdout.write(
      Buffer.concat([
        Buffer.from([(fin ? 0x80 : 0) + opcode, body.length]),
        body,
      ])
    );
  }

  reply(message: unknown): void {
    this.send(JSON.stringify(message));
  }

  textMessages(): Array<{ id?: string; method?: string }> {
    return this.frames
      .filter((frame) => frame.opcode === OPCODE_TEXT)
      .map((frame) => JSON.parse(frame.payload.toString("utf8")));
  }

  private take(chunk: Buffer): void {
    this.received = Buffer.concat([this.received, chunk]);
    if (this.upgradeRequest === null) {
      const end = this.received.indexOf("\r\n\r\n");
      if (end < 0) {
        return;
      }
      this.upgradeRequest = this.received.subarray(0, end).toString("utf8");
      this.received = this.received.subarray(end + 4);
    }
    const { frames, remainder } = decodeCodexDaemonFrames(this.received);
    this.received = Buffer.from(remainder);
    this.frames.push(...frames);
  }
}

let proxy: FakeProxy;

beforeEach(() => {
  proxy = new FakeProxy();
  spawnMock.mockReset();
  spawnMock.mockReturnValue(proxy.child);
});

function open(requestTimeoutMs = 1000) {
  return openCodexDaemon({
    codexPath: "/fake/codex",
    socketPath: "/the/daemon.sock",
    connectTimeoutMs: 5000,
    requestTimeoutMs,
  });
}

async function nextTick(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

async function connected(requestTimeoutMs = 1000) {
  const pending = open(requestTimeoutMs);
  await nextTick();
  proxy.stdout.write(proxy.upgradeAnswer());
  await vi.waitFor(() => {
    if (proxy.textMessages().length !== 1) {
      throw new Error("initialize not received yet");
    }
  });
  proxy.reply({ id: proxy.textMessages()[0]?.id, result: {} });
  const daemon = await pending;
  if (daemon === null) {
    throw new Error("expected a connection");
  }
  return daemon;
}

function lastRequestId(): string | undefined {
  return proxy.textMessages().at(-1)?.id;
}

describe("Codex daemon frame decoding edges", () => {
  it("encodes a Buffer payload byte for byte", () => {
    const payload = Buffer.from([0x00, 0xff, 0x10]);
    const [frame] = decodeCodexDaemonFrames(
      encodeCodexDaemonFrame(payload, OPCODE_BINARY)
    ).frames;

    expect(frame?.opcode).toBe(OPCODE_BINARY);
    expect(frame?.fin).toBe(true);
    expect([...(frame?.payload ?? [])]).toEqual([0x00, 0xff, 0x10]);
  });

  it("waits for the mask bytes of a masked header before decoding", () => {
    const frame = encodeCodexDaemonFrame("hello");
    const partial = frame.subarray(0, 4);

    const { frames, remainder } = decodeCodexDaemonFrames(partial);

    expect(frames).toEqual([]);
    expect(remainder).toHaveLength(4);
  });

  it("throws on a 64-bit length above the frame cap", () => {
    const header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(8 * 1024 * 1024 + 1), 2);

    expect(() => decodeCodexDaemonFrames(header)).toThrow(
      "Codex daemon frame is too large"
    );
  });

  it("accepts a 64-bit length at the frame cap and waits for the body", () => {
    const header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(8 * 1024 * 1024), 2);

    const { frames, remainder } = decodeCodexDaemonFrames(header);

    expect(frames).toEqual([]);
    expect(remainder).toHaveLength(10);
  });
});

describe("Codex daemon connection frames", () => {
  it("waits for the whole upgrade answer across chunks", async () => {
    const pending = open();
    await nextTick();
    const answer = proxy.upgradeAnswer();
    proxy.stdout.write(answer.slice(0, 10));
    await nextTick();
    expect(proxy.textMessages()).toEqual([]);

    proxy.stdout.write(answer.slice(10));
    await vi.waitFor(() => {
      expect(proxy.textMessages().map((m) => m.method)).toEqual(["initialize"]);
    });
    proxy.reply({ id: lastRequestId(), result: {} });
    expect(await pending).not.toBeNull();
  });

  it("answers a ping with a pong carrying the same payload", async () => {
    await connected();

    proxy.send("beat", OPCODE_PING);

    await vi.waitFor(() => {
      expect(proxy.frames.some((f) => f.opcode === OPCODE_PONG)).toBe(true);
    });
    const pong = proxy.frames.find((f) => f.opcode === OPCODE_PONG);
    expect(pong?.payload.toString("utf8")).toBe("beat");
  });

  it("closes, kills the proxy, and rejects in-flight requests on a close frame", async () => {
    const daemon = await connected();
    const inFlight = daemon.request("thread/read", {});

    proxy.send("", OPCODE_CLOSE);

    await expect(inFlight).rejects.toThrow("Codex daemon connection closed");
    expect(proxy.killed).toBe(1);
    await expect(daemon.request("thread/read", {})).rejects.toThrow(
      "Codex daemon connection closed"
    );
  });

  it("ignores binary, fragmented, non-JSON, and unknown-id frames", async () => {
    const daemon = await connected();
    const result = daemon.request("thread/read", {});
    const id = lastRequestId();
    const settled = vi.fn();
    result.then(settled, settled);

    proxy.send(JSON.stringify({ id, result: "binary" }), OPCODE_BINARY);
    proxy.send(JSON.stringify({ id, result: "fragment" }), OPCODE_TEXT, false);
    proxy.send("not json");
    proxy.reply({ id: "someone-else", result: "other" });
    await nextTick();
    expect(settled).not.toHaveBeenCalled();

    proxy.reply({ id, result: "mine" });
    await expect(result).resolves.toBe("mine");
  });

  it("rejects with a generic message when the error carries none", async () => {
    const daemon = await connected();
    const result = daemon.request("turn/start", {});

    proxy.reply({ id: lastRequestId(), error: {} });

    await expect(result).rejects.toThrow("Codex daemon request failed");
  });

  it("closes the connection when an oversized frame arrives", async () => {
    const daemon = await connected();
    const inFlight = daemon.request("thread/read", {});
    const header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(8 * 1024 * 1024 + 1), 2);

    proxy.stdout.write(header);

    await expect(inFlight).rejects.toThrow("Codex daemon connection closed");
    expect(proxy.killed).toBe(1);
  });

  it("close is idempotent", async () => {
    const daemon = await connected();

    daemon.close();
    daemon.close();

    expect(proxy.killed).toBe(1);
  });
});
