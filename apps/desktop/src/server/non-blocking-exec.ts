import {
  type SpawnOptions,
  type StdioOptions,
  spawn,
} from "node:child_process";
import { constants as osConstants } from "node:os";

const SYNC_DEFAULT_MAX_BUFFER = 1024 * 1024;

const SYNC_KILL_SIGNAL: NodeJS.Signals = "SIGTERM";

export type NonBlockingExecFileOptions = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  encoding?: BufferEncoding | "buffer";
  stdio?: StdioOptions;
  timeout?: number;
  maxBuffer?: number;
};

export type NonBlockingExecOptions = NonBlockingExecFileOptions & {
  shell?: string;
};

type StringEncodingOptions = { encoding: BufferEncoding };

type SyncShapedResult = {
  error?: NodeJS.ErrnoException;
  status: number | null;
  signal: NodeJS.Signals | null;
  output: Array<string | Buffer | null> | null;
  pid: number;
  stdout: string | Buffer | null | undefined;
  stderr: string | Buffer | null | undefined;
};

type ErrnoSpawnError = NodeJS.ErrnoException & { spawnargs?: string[] };

export function execFileNonBlocking(
  file: string,
  args: readonly string[],
  options: NonBlockingExecFileOptions & StringEncodingOptions
): Promise<string>;
export function execFileNonBlocking(
  file: string,
  args: readonly string[],
  options?: NonBlockingExecFileOptions
): Promise<Buffer>;
export async function execFileNonBlocking(
  file: string,
  args: readonly string[],
  options: NonBlockingExecFileOptions = {}
): Promise<string | Buffer> {
  const result = await runLikeSpawnSync(
    file,
    args,
    { cwd: options.cwd, env: options.env, stdio: options.stdio ?? "pipe" },
    options
  );
  return finishLikeSync(result, options, [file, ...args].join(" "));
}

export function execNonBlocking(
  command: string,
  options: NonBlockingExecOptions & StringEncodingOptions
): Promise<string>;
export function execNonBlocking(
  command: string,
  options?: NonBlockingExecOptions
): Promise<Buffer>;
export async function execNonBlocking(
  command: string,
  options: NonBlockingExecOptions = {}
): Promise<string | Buffer> {
  const result = await runLikeSpawnSync(
    command,
    [],
    {
      cwd: options.cwd,
      env: options.env,
      stdio: options.stdio ?? "pipe",
      shell: options.shell ?? true,
    },
    options
  );
  return finishLikeSync(result, options, command);
}

function finishLikeSync(
  result: SyncShapedResult,
  options: NonBlockingExecFileOptions,
  commandText: string
): string | Buffer {
  if (!options.stdio && result.stderr) {
    process.stderr.write(result.stderr);
  }
  const error = syncShapedError(result, commandText);
  if (error) {
    throw error;
  }
  return result.stdout as string | Buffer;
}

function syncShapedError(
  result: SyncShapedResult,
  commandText: string
): Error | undefined {
  if (result.error) {
    return Object.assign(result.error, result);
  }
  if (result.status !== 0) {
    let message = `Command failed: ${commandText}`;
    if (result.stderr && result.stderr.length > 0) {
      message += `\n${result.stderr.toString()}`;
    }
    return Object.assign(new Error(message), result);
  }
  return;
}

function spawnSyncError(
  code: string,
  file: string,
  args: readonly string[]
): ErrnoSpawnError {
  const syscall = `spawnSync ${file}`;
  const error: ErrnoSpawnError = new Error(`${syscall} ${code}`);
  const errno = (osConstants.errno as Record<string, number | undefined>)[code];
  error.errno = errno === undefined ? undefined : -errno;
  error.code = code;
  error.syscall = syscall;
  error.path = file;
  error.spawnargs = [...args];
  return error;
}

function runLikeSpawnSync(
  file: string,
  args: readonly string[],
  spawnOptions: SpawnOptions,
  options: NonBlockingExecFileOptions
): Promise<SyncShapedResult> {
  return new Promise((resolve) => {
    const maxBuffer = options.maxBuffer ?? SYNC_DEFAULT_MAX_BUFFER;
    const child = spawn(file, [...args], spawnOptions);
    const reportedFile = child.spawnfile;
    const reportedArgs = child.spawnargs.slice(1);
    child.stdin?.on("error", () => undefined);
    child.stdin?.end();
    const streams = [child.stdout, child.stderr] as const;
    const chunks: [Buffer[], Buffer[]] = [[], []];
    const sizes = [0, 0];
    let failure: ErrnoSpawnError | undefined;
    let settled = false;

    const failAndKill = (code: string): void => {
      if (failure) {
        return;
      }
      failure = spawnSyncError(code, reportedFile, reportedArgs);
      child.kill(SYNC_KILL_SIGNAL);
      for (const stream of streams) {
        stream?.destroy();
      }
    };

    const timer =
      options.timeout !== undefined && options.timeout > 0
        ? setTimeout(() => failAndKill("ETIMEDOUT"), options.timeout)
        : undefined;

    streams.forEach((stream, index) => {
      stream?.on("data", (chunk: Buffer) => {
        if (sizes[index] > maxBuffer) {
          return;
        }
        chunks[index].push(chunk);
        sizes[index] += chunk.length;
        if (sizes[index] > maxBuffer) {
          failAndKill("ENOBUFS");
        }
      });
    });

    const settle = (result: SyncShapedResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer) {
        clearTimeout(timer);
      }
      resolve(result);
    };

    const collected = (index: 0 | 1): string | Buffer | null => {
      if (!streams[index]) {
        return null;
      }
      const buffer = Buffer.concat(chunks[index]);
      return options.encoding && options.encoding !== "buffer"
        ? buffer.toString(options.encoding)
        : buffer;
    };

    child.on("error", (error: NodeJS.ErrnoException) => {
      if (child.pid !== undefined) {
        return;
      }
      settle({
        error: spawnSyncError(
          error.code ?? "UNKNOWN",
          reportedFile,
          reportedArgs
        ),
        status: null,
        signal: null,
        output: null,
        pid: 0,
        stdout: undefined,
        stderr: undefined,
      });
    });

    child.on("close", (code, signal) => {
      const stdout = collected(0);
      const stderr = collected(1);
      settle({
        ...(failure ? { error: failure } : {}),
        status: code,
        signal,
        output: [null, stdout, stderr],
        pid: child.pid ?? 0,
        stdout,
        stderr,
      });
    });
  });
}
