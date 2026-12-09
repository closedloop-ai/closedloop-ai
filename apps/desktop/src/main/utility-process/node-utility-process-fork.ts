import {
  type ChildProcess,
  fork,
  type Serializable,
  type StdioOptions,
} from "node:child_process";
import { EventEmitter } from "node:events";
import { constants } from "node:os";
import type { Readable } from "node:stream";

export type NodeUtilityProcessStdio = "pipe" | "ignore" | "inherit";

export type NodeUtilityProcessForkOptions = {
  serviceName?: string;
  stdio?: NodeUtilityProcessStdio | NodeUtilityProcessStdio[];
  env?: NodeJS.ProcessEnv;
  execArgv?: string[];
  cwd?: string;
};

export class NodeUtilityProcess extends EventEmitter {
  readonly stdout: Readable | null;
  readonly stderr: Readable | null;
  private readonly child: ChildProcess;
  private exited = false;

  constructor(child: ChildProcess) {
    super();
    this.child = child;
    this.stdout = child.stdout;
    this.stderr = child.stderr;
    child.on("spawn", () => this.emit("spawn"));
    child.on("message", (message: unknown) => this.emit("message", message));
    child.on("exit", (code, signal) =>
      this.emitExit(exitCodeFor(code, signal))
    );
    child.on("error", () => {
      if (child.pid === undefined) {
        this.emitExit(null);
      }
    });
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  postMessage(message: Serializable): void {
    if (!this.child.connected) {
      return;
    }
    this.child.send(message, ignoreAsyncSendFailure);
  }

  kill(): boolean {
    return this.child.kill();
  }

  private emitExit(code: number | null): void {
    if (this.exited) {
      return;
    }
    this.exited = true;
    this.emit("exit", code);
  }
}

export function forkNodeUtilityProcess(
  modulePath: string,
  args: string[] = [],
  options: NodeUtilityProcessForkOptions = {}
): NodeUtilityProcess {
  const child = fork(modulePath, args, {
    serialization: "advanced",
    stdio: nodeStdio(options.stdio),
    env: options.env,
    execArgv: options.execArgv ?? [],
    cwd: options.cwd,
  });
  return new NodeUtilityProcess(child);
}

function nodeStdio(
  stdio: NodeUtilityProcessForkOptions["stdio"] = "inherit"
): StdioOptions {
  if (typeof stdio === "string") {
    return [stdio, stdio, stdio, "ipc"];
  }
  const [stdin = "ignore", stdout = "inherit", stderr = "inherit"] = stdio;
  return [stdin, stdout, stderr, "ipc"];
}

function exitCodeFor(
  code: number | null,
  signal: NodeJS.Signals | null
): number | null {
  if (code !== null) {
    return code;
  }
  return signal === null ? null : constants.signals[signal];
}

function ignoreAsyncSendFailure(): void {}

export type UtilityProcessForkFn = (
  modulePath: string,
  args: string[],
  options: NodeUtilityProcessForkOptions
) => NodeUtilityProcess;
