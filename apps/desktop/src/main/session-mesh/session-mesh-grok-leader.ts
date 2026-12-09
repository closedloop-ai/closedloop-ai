import { type ChildProcess, spawn } from "node:child_process";

export type GrokLeader = {
  request(method: string, params: unknown): Promise<unknown>;
  submit(method: string, params: unknown, settleMs: number): Promise<void>;
  close(): void;
};

const MAX_BUFFERED_CHARS = 8 * 1024 * 1024;

export function openGrokLeader(input: {
  grokPath: string;
  socketPath: string;
  connectTimeoutMs: number;
  requestTimeoutMs: number;
  env?: NodeJS.ProcessEnv;
}): Promise<GrokLeader | null> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(
        input.grokPath,
        ["agent", "--leader", "--leader-socket", input.socketPath, "stdio"],
        { stdio: ["pipe", "pipe", "ignore"], env: input.env ?? process.env }
      );
    } catch {
      resolve(null);
      return;
    }
    const connection = new Connection(child, input.requestTimeoutMs);
    let settled = false;
    const settle = (leader: GrokLeader | null) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (!leader) {
        connection.close();
      }
      resolve(leader);
    };
    const timer = setTimeout(() => settle(null), input.connectTimeoutMs);
    child.once("error", () => settle(null));
    child.once("close", () => settle(null));
    connection
      .request("initialize", {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: {
          name: "closedloop_desktop_session_mesh",
          title: "ClosedLoop Session Mesh",
          version: "1",
        },
      })
      .then(() => settle(connection))
      .catch(() => settle(null));
  });
}

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

class Connection implements GrokLeader {
  private readonly child: ChildProcess;
  private readonly requestTimeoutMs: number;
  private readonly pending = new Map<string, Pending>();
  private buffer = "";
  private closed = false;
  private nextId = 1;

  constructor(child: ChildProcess, requestTimeoutMs: number) {
    this.child = child;
    this.requestTimeoutMs = requestTimeoutMs;
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => this.receive(chunk));
    child.stdin?.on("error", () => this.fail("Grok leader connection lost"));
    child.once("close", () => this.fail("Grok leader connection closed"));
    child.once("error", () => this.fail("Grok leader client failed"));
  }

  request(method: string, params: unknown): Promise<unknown> {
    return this.write(method, params, this.requestTimeoutMs, true);
  }

  async submit(method: string, params: unknown, settleMs: number) {
    await this.write(method, params, settleMs, false);
  }

  close(): void {
    this.fail("Grok leader connection closed");
    try {
      this.child.stdin?.end();
    } catch {}
    this.child.kill();
  }

  private write(
    method: string,
    params: unknown,
    waitMs: number,
    mustAnswer: boolean
  ): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(new Error("Grok leader connection closed"));
    }
    const id = `closedloop-mesh-${this.nextId}`;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        if (mustAnswer) {
          reject(new Error(`${method} timed out`));
        } else {
          resolve(undefined);
        }
      }, waitMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin?.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`
      );
    });
  }

  private fail(reason: string): void {
    this.closed = true;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
      this.pending.delete(id);
    }
  }

  private receive(chunk: string): void {
    this.buffer += chunk;
    let newline = this.buffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      this.readLine(line);
      newline = this.buffer.indexOf("\n");
    }
    if (this.buffer.length > MAX_BUFFERED_CHARS) {
      this.close();
    }
  }

  private readLine(line: string): void {
    let message: { id?: unknown; result?: unknown; error?: unknown };
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    const pending = this.pending.get(String(message.id));
    if (!pending) {
      return;
    }
    this.pending.delete(String(message.id));
    clearTimeout(pending.timer);
    if (message.error === undefined) {
      pending.resolve(message.result);
    } else {
      pending.reject(new Error("Grok leader refused the request"));
    }
  }
}
