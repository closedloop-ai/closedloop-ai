import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import {
  getShellPath,
  resolveBinaryFromLoginShell,
} from "../../server/shell-path.js";
import { getCodexHome } from "../util/codex-home-paths.js";
import {
  type CodexDaemon,
  openCodexDaemon,
} from "./session-mesh-codex-daemon.js";

export type SessionMeshCodexWake = {
  isLoaded(threadId: string, cwd?: string): Promise<boolean>;
  send(input: {
    threadId: string;
    cwd: string;
    notice: string;
    stillWanted?: () => boolean;
  }): Promise<boolean>;
};

export const VERSION = /(?:^|\s)(\d+)\.(\d+)\.(\d+)(?:\s|$)/;
const CONNECT_TIMEOUT_MS = 3000;
const REQUEST_TIMEOUT_MS = 3000;
const VERSION_TIMEOUT_MS = 2000;
export const SESSION_MESH_CODEX_TARGET_CACHE_MS = 10 * 60 * 1000;
export const SESSION_MESH_CODEX_MISSING_TARGET_CACHE_MS = 30 * 1000;
const run = promisify(execFile);

export function supportsSessionMeshCodexWake(version: string): boolean {
  const parsed = VERSION.exec(version);
  if (!parsed) {
    return false;
  }
  const [major, minor, patch] = parsed.slice(1).map(Number);
  return major === 0 && (minor > 167 || (minor === 167 && patch >= 2));
}

const threadRead = z.object({
  thread: z.object({
    id: z.string(),
    status: z.object({ type: z.string() }),
    cwd: z.string().nullish(),
  }),
});
const turnStarted = z.object({ turn: z.object({ id: z.string().min(1) }) });

export function createSessionMeshCodexWake(deps: {
  open: () => Promise<CodexDaemon | null>;
  log: (message: string) => void;
}): SessionMeshCodexWake {
  const withDaemon = async <T>(
    fallback: T,
    use: (daemon: CodexDaemon) => Promise<T>
  ): Promise<T> => {
    let daemon: CodexDaemon | null = null;
    try {
      daemon = await deps.open();
      return daemon ? await use(daemon) : fallback;
    } catch (error) {
      deps.log(`Session Mesh Codex wake did not complete: ${String(error)}`);
      return fallback;
    } finally {
      daemon?.close();
    }
  };
  const read = async (daemon: CodexDaemon, threadId: string) => {
    const parsed = threadRead.safeParse(
      await daemon.request("thread/read", { threadId, includeTurns: false })
    );
    return parsed.success && parsed.data.thread.id === threadId
      ? parsed.data.thread
      : null;
  };
  return {
    isLoaded: (threadId) =>
      withDaemon(false, async (daemon) => {
        const thread = await read(daemon, threadId);
        return (
          thread?.status.type === "idle" || thread?.status.type === "active"
        );
      }),
    send: ({ threadId, cwd, notice, stillWanted }) =>
      withDaemon(false, async (daemon) => {
        const thread = await read(daemon, threadId);
        if (
          thread?.status.type !== "idle" ||
          !(thread.cwd && sameDirectory(thread.cwd, cwd))
        ) {
          return false;
        }
        if (stillWanted && !stillWanted()) {
          return false;
        }
        const started = turnStarted.safeParse(
          await daemon.request("turn/start", {
            threadId,
            cwd,
            input: [{ type: "text", text: notice }],
          })
        );
        return started.success;
      }),
  };
}

export async function resolveSessionMeshCodexDaemonTarget(deps: {
  resolveBinary: () => Promise<{ path: string; source: string }>;
  readVersion: (codexPath: string) => Promise<string>;
  socketPath: string;
  socketExists: (socketPath: string) => boolean;
}): Promise<{ codexPath: string; socketPath: string } | null> {
  const binary = await deps.resolveBinary();
  if (binary.source === "fallback" || binary.source === "override_invalid") {
    return null;
  }
  let version: string;
  try {
    version = await deps.readVersion(binary.path);
  } catch {
    return null;
  }
  if (
    !(
      supportsSessionMeshCodexWake(version) &&
      deps.socketExists(deps.socketPath)
    )
  ) {
    return null;
  }
  return { codexPath: binary.path, socketPath: deps.socketPath };
}

export function defaultSessionMeshCodexWake(
  log: (message: string) => void
): SessionMeshCodexWake {
  const target = cacheSessionMeshCodexDaemonTarget(async () => {
    const env = { ...process.env, PATH: await getShellPath() };
    return resolveSessionMeshCodexDaemonTarget({
      resolveBinary: () => resolveBinaryFromLoginShell("codex"),
      readVersion: async (codexPath) =>
        (
          await run(codexPath, ["--version"], {
            env,
            timeout: VERSION_TIMEOUT_MS,
            maxBuffer: 16_384,
          })
        ).stdout,
      socketPath: path.join(
        getCodexHome(),
        "app-server-control",
        "app-server-control.sock"
      ),
      socketExists: existsSync,
    });
  });
  return createSessionMeshCodexWake({
    log,
    open: async () => {
      const found = await target();
      return found
        ? openCodexDaemon({
            ...found,
            connectTimeoutMs: CONNECT_TIMEOUT_MS,
            requestTimeoutMs: REQUEST_TIMEOUT_MS,
            env: { ...process.env, PATH: await getShellPath() },
          })
        : null;
    },
  });
}

export function cacheSessionMeshCodexDaemonTarget<T>(
  resolve: () => Promise<T | null>,
  now: () => number = Date.now
): () => Promise<T | null> {
  let cached: { at: number; target: T | null } | null = null;
  return async () => {
    const lifetime = cached?.target
      ? SESSION_MESH_CODEX_TARGET_CACHE_MS
      : SESSION_MESH_CODEX_MISSING_TARGET_CACHE_MS;
    if (!cached || now() - cached.at > lifetime) {
      cached = { at: now(), target: await resolve() };
    }
    return cached.target;
  };
}

export function sameDirectory(left: string, right: string): boolean {
  return canonical(left) === canonical(right);
}

function canonical(directory: string): string {
  try {
    return realpathSync(directory);
  } catch {
    return path.resolve(directory);
  }
}
