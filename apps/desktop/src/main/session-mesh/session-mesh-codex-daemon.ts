import { type ChildProcess, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";

export type CodexDaemon = {
  request(method: string, params: unknown): Promise<unknown>;
  close(): void;
};

const WEBSOCKET_ACCEPT_SUFFIX = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const HEADER_END = "\r\n\r\n";
const STATUS_SWITCHING = /^HTTP\/1\.1 101\b/;
const OPCODE_TEXT = 0x1;
const OPCODE_CLOSE = 0x8;
const OPCODE_PING = 0x9;
const OPCODE_PONG = 0xa;

export function encodeCodexDaemonFrame(
  payload: string | Buffer,
  opcode = OPCODE_TEXT
): Buffer {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const mask = randomBytes(4);
  let header: Buffer;
  if (body.length < 126) {
    header = Buffer.from([0x80 + opcode, 0x80 + body.length]);
  } else if (body.length <= 0xff_ff) {
    header = Buffer.alloc(4);
    header[0] = 0x80 + opcode;
    header[1] = 0x80 + 126;
    header.writeUInt16BE(body.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 + opcode;
    header[1] = 0x80 + 127;
    header.writeBigUInt64BE(BigInt(body.length), 2);
  }
  const masked = Buffer.from(body);
  for (let index = 0; index < masked.length; index += 1) {
    masked[index] = xor(masked[index] ?? 0, mask[index % 4] ?? 0);
  }
  return Buffer.concat([header, mask, masked]);
}

type Frame = { fin: boolean; opcode: number; payload: Buffer };

export function decodeCodexDaemonFrames(buffer: Buffer): {
  frames: Frame[];
  remainder: Buffer;
} {
  const frames: Frame[] = [];
  let offset = 0;
  for (;;) {
    const header = readFrameHeader(buffer, offset);
    const end = header ? header.start + header.length : 0;
    if (!header || buffer.length < end) {
      break;
    }
    const payload = Buffer.from(buffer.subarray(header.start, end));
    if (header.mask) {
      for (let index = 0; index < payload.length; index += 1) {
        payload[index] = xor(payload[index] ?? 0, header.mask[index % 4] ?? 0);
      }
    }
    frames.push({ fin: header.fin, opcode: header.opcode, payload });
    offset = end;
  }
  return { frames, remainder: buffer.subarray(offset) };
}

function readFrameHeader(
  buffer: Buffer,
  offset: number
): {
  fin: boolean;
  opcode: number;
  length: number;
  start: number;
  mask: Buffer | null;
} | null {
  if (buffer.length - offset < 2) {
    return null;
  }
  const first = buffer[offset] ?? 0;
  const second = buffer[offset + 1] ?? 0;
  const short = second % 0x80;
  let length = short;
  let headerLength = 2;
  if (short === 126) {
    headerLength = 4;
  } else if (short === 127) {
    headerLength = 10;
  }
  const maskLength = second >= 0x80 ? 4 : 0;
  if (buffer.length - offset < headerLength + maskLength) {
    return null;
  }
  if (short === 126) {
    length = buffer.readUInt16BE(offset + 2);
  } else if (short === 127) {
    const wide = buffer.readBigUInt64BE(offset + 2);
    if (wide > BigInt(MAX_FRAME_BYTES)) {
      throw new Error("Codex daemon frame is too large");
    }
    length = Number(wide);
  }
  const start = offset + headerLength + maskLength;
  return {
    fin: first >= 0x80,
    opcode: first % 0x10,
    length,
    start,
    mask: maskLength ? buffer.subarray(offset + headerLength, start) : null,
  };
}

export function openCodexDaemon(input: {
  codexPath: string;
  socketPath: string;
  connectTimeoutMs: number;
  requestTimeoutMs: number;
  env?: NodeJS.ProcessEnv;
}): Promise<CodexDaemon | null> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(
        input.codexPath,
        ["app-server", "proxy", "--sock", input.socketPath],
        { stdio: ["pipe", "pipe", "ignore"], env: input.env ?? process.env }
      );
    } catch {
      resolve(null);
      return;
    }
    const connection = new Connection(child, input.requestTimeoutMs);
    let settled = false;
    const settle = (daemon: CodexDaemon | null) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (!daemon) {
        connection.close();
      }
      resolve(daemon);
    };
    const timer = setTimeout(() => settle(null), input.connectTimeoutMs);
    child.once("error", () => settle(null));
    child.once("close", () => settle(null));
    connection
      .handshake()
      .then(() =>
        connection.request("initialize", {
          clientInfo: {
            name: "closedloop_desktop_session_mesh",
            title: "ClosedLoop Session Mesh",
            version: "1",
          },
          capabilities: {
            experimentalApi: true,
            optOutNotificationMethods: ["item/agentMessage/delta"],
          },
        })
      )
      .then(() => {
        connection.notify("initialized");
        settle(connection);
      })
      .catch(() => settle(null));
  });
}

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

class Connection implements CodexDaemon {
  private readonly child: ChildProcess;
  private readonly requestTimeoutMs: number;
  private readonly key = randomBytes(16).toString("base64");
  private readonly pending = new Map<string, Pending>();
  private buffer: Buffer = Buffer.alloc(0);
  private upgraded = false;
  private closed = false;
  private nextId = 1;
  private onUpgrade: ((error?: Error) => void) | null = null;

  constructor(child: ChildProcess, requestTimeoutMs: number) {
    this.child = child;
    this.requestTimeoutMs = requestTimeoutMs;
    child.stdout?.on("data", (chunk: Buffer) => this.receive(chunk));
    child.stdin?.on("error", () => this.fail("Codex daemon connection lost"));
    child.once("close", () => this.fail("Codex daemon connection closed"));
    child.once("error", () => this.fail("Codex daemon proxy failed"));
  }

  handshake(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.onUpgrade = (error) => (error ? reject(error) : resolve());
      this.child.stdin?.write(
        [
          "GET /rpc HTTP/1.1",
          "Host: localhost",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Key: ${this.key}`,
          "Sec-WebSocket-Version: 13",
          "",
          "",
        ].join("\r\n")
      );
    });
  }

  request(method: string, params: unknown): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(new Error("Codex daemon connection closed"));
    }
    const id = `closedloop-mesh-${this.nextId}`;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, this.requestTimeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ id, method, params });
    });
  }

  notify(method: string): void {
    this.send({ method, params: {} });
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.fail("Codex daemon connection closed");
    try {
      this.child.stdin?.write(encodeCodexDaemonFrame("", OPCODE_CLOSE));
      this.child.stdin?.end();
    } catch {}
    this.child.kill();
  }

  private send(message: unknown): void {
    this.child.stdin?.write(encodeCodexDaemonFrame(JSON.stringify(message)));
  }

  private fail(reason: string): void {
    this.closed = true;
    this.onUpgrade?.(new Error(reason));
    this.onUpgrade = null;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
      this.pending.delete(id);
    }
  }

  private receive(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (!(this.upgraded || this.readUpgrade())) {
      return;
    }
    let decoded: ReturnType<typeof decodeCodexDaemonFrames>;
    try {
      decoded = decodeCodexDaemonFrames(this.buffer);
    } catch {
      this.close();
      return;
    }
    this.buffer = decoded.remainder;
    for (const frame of decoded.frames) {
      this.readFrame(frame);
    }
  }

  private readUpgrade(): boolean {
    const end = this.buffer.indexOf(HEADER_END);
    if (end < 0) {
      return false;
    }
    const headers = this.buffer.subarray(0, end).toString("utf8");
    this.buffer = this.buffer.subarray(end + HEADER_END.length);
    const accept = createHash("sha1")
      .update(`${this.key}${WEBSOCKET_ACCEPT_SUFFIX}`)
      .digest("base64");
    const accepted =
      STATUS_SWITCHING.test(headers) &&
      headers
        .split("\r\n")
        .some(
          (line) =>
            line.toLowerCase().startsWith("sec-websocket-accept:") &&
            line.slice(line.indexOf(":") + 1).trim() === accept
        );
    if (!accepted) {
      this.onUpgrade?.(new Error("Codex daemon refused the connection"));
      this.onUpgrade = null;
      return false;
    }
    this.upgraded = true;
    this.onUpgrade?.();
    this.onUpgrade = null;
    return true;
  }

  private readFrame(frame: Frame): void {
    if (frame.opcode === OPCODE_PING) {
      this.child.stdin?.write(
        encodeCodexDaemonFrame(frame.payload, OPCODE_PONG)
      );
      return;
    }
    if (frame.opcode === OPCODE_CLOSE) {
      this.close();
      return;
    }
    if (frame.opcode !== OPCODE_TEXT || !frame.fin) {
      return;
    }
    let message: {
      id?: unknown;
      result?: unknown;
      error?: { message?: string };
    };
    try {
      message = JSON.parse(frame.payload.toString("utf8"));
    } catch {
      return;
    }
    const pending = this.pending.get(String(message.id));
    if (!pending) {
      return;
    }
    this.pending.delete(String(message.id));
    clearTimeout(pending.timer);
    if (message.error) {
      pending.reject(
        new Error(message.error.message ?? "Codex daemon request failed")
      );
    } else {
      pending.resolve(message.result);
    }
  }
}

function xor(left: number, right: number): number {
  // biome-ignore lint/suspicious/noBitwiseOperators: WebSocket masking is a byte-wise XOR
  return left ^ right;
}
