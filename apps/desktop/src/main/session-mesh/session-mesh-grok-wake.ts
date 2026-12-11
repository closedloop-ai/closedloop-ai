import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import {
  getShellPath,
  resolveBinaryFromLoginShell,
} from "../../server/shell-path.js";
import { isGrokSessionCollectionEnabled } from "../settings/grok-collection-flag.js";
import { getGrokHome } from "../util/grok-home-paths.js";
import {
  cacheSessionMeshCodexDaemonTarget,
  type SessionMeshCodexWake,
  sameDirectory,
} from "./session-mesh-codex-wake.js";
import { type GrokLeader, openGrokLeader } from "./session-mesh-grok-leader.js";
import { supportsSessionMeshGrokHooks } from "./session-mesh-harness-support.js";

export type SessionMeshGrokWake = SessionMeshCodexWake;

const CONNECT_TIMEOUT_MS = 5000;
const REQUEST_TIMEOUT_MS = 5000;
const VERSION_TIMEOUT_MS = 2000;
const PROMPT_SETTLE_MS = 1500;
const MAX_LIST_PAGES = 20;
const run = promisify(execFile);

const sessionList = z.object({
  sessions: z.array(z.object({ sessionId: z.string(), cwd: z.string() })),
  nextCursor: z.string().min(1).nullish(),
});

export function createSessionMeshGrokWake(deps: {
  open: () => Promise<GrokLeader | null>;
  log: (message: string) => void;
}): SessionMeshGrokWake {
  const withLeader = async <T>(
    fallback: T,
    use: (leader: GrokLeader) => Promise<T>
  ): Promise<T> => {
    let leader: GrokLeader | null = null;
    try {
      leader = await deps.open();
      return leader ? await use(leader) : fallback;
    } catch (error) {
      deps.log(`Session Mesh Grok wake did not complete: ${String(error)}`);
      return fallback;
    } finally {
      leader?.close();
    }
  };
  return {
    isLoaded: (sessionId, cwd) =>
      withLeader(false, (leader) => isListed(leader, sessionId, cwd)),
    send: ({ threadId, cwd, notice, stillWanted }) =>
      withLeader(false, async (leader) => {
        if (!(await isListed(leader, threadId, cwd))) {
          return false;
        }
        await leader.request("session/load", {
          sessionId: threadId,
          cwd,
          mcpServers: [],
        });
        if (stillWanted && !stillWanted()) {
          return false;
        }
        await leader.submit(
          "session/prompt",
          { sessionId: threadId, prompt: [{ type: "text", text: notice }] },
          PROMPT_SETTLE_MS
        );
        return true;
      }),
  };
}

async function isListed(
  leader: GrokLeader,
  sessionId: string,
  cwd: string | undefined
): Promise<boolean> {
  if (!cwd) {
    return false;
  }
  let cursor: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
    const parsed = sessionList.safeParse(
      await leader.request("session/list", cursor ? { cwd, cursor } : { cwd })
    );
    if (!parsed.success) {
      return false;
    }
    const listed = parsed.data.sessions.find(
      (session) => session.sessionId === sessionId
    );
    if (listed) {
      return sameDirectory(listed.cwd, cwd);
    }
    cursor = parsed.data.nextCursor ?? undefined;
    if (!cursor) {
      return false;
    }
  }
  return false;
}

export async function resolveSessionMeshGrokLeaderTarget(deps: {
  resolveBinary: () => Promise<{ path: string; source: string }>;
  readVersion: (grokPath: string) => Promise<string>;
  socketPath: string;
  socketExists: (socketPath: string) => boolean;
}): Promise<{ grokPath: string; socketPath: string } | null> {
  if (!isGrokSessionCollectionEnabled()) {
    return null;
  }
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
      supportsSessionMeshGrokHooks(version) &&
      deps.socketExists(deps.socketPath)
    )
  ) {
    return null;
  }
  return { grokPath: binary.path, socketPath: deps.socketPath };
}

export function defaultSessionMeshGrokWake(
  log: (message: string) => void
): SessionMeshGrokWake {
  const target = cacheSessionMeshCodexDaemonTarget(async () => {
    const env = { ...process.env, PATH: await getShellPath() };
    return resolveSessionMeshGrokLeaderTarget({
      resolveBinary: () => resolveBinaryFromLoginShell("grok"),
      readVersion: async (grokPath) =>
        (
          await run(grokPath, ["--version"], {
            env,
            timeout: VERSION_TIMEOUT_MS,
            maxBuffer: 16_384,
          })
        ).stdout,
      socketPath:
        process.env.GROK_LEADER_SOCKET?.trim() ||
        path.join(getGrokHome(), "leader.sock"),
      socketExists: existsSync,
    });
  });
  return createSessionMeshGrokWake({
    log,
    open: async () => {
      const found = isGrokSessionCollectionEnabled() ? await target() : null;
      return found
        ? openGrokLeader({
            ...found,
            connectTimeoutMs: CONNECT_TIMEOUT_MS,
            requestTimeoutMs: REQUEST_TIMEOUT_MS,
            env: { ...process.env, PATH: await getShellPath() },
          })
        : null;
    },
  });
}
