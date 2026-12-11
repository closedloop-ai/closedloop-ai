import { readdirSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { MAX_METADATA_STRING_CHARS } from "@repo/lib/agent-sessions/metadata-preview";
import type { ClaudeDesktopOrigin } from "@repo/lib/harness/types";
import { z } from "zod";
import { yieldToEventLoop } from "../engine/cooperative-yield.js";
import { HistoricalParseWorkerLimits } from "../engine/historical-parse-worker-limits-and-clamping.js";

export const CLAUDE_DESKTOP_SESSIONS_HOME_ENV = "CLAUDE_DESKTOP_SESSIONS_HOME";

const MAX_SIDECAR_FILES = 20_000;

const REFRESH_TTL_MS = 5000;

const REFRESH_YIELD_EVERY = 256;

export const MAX_SIDECAR_BYTES = 256 * 1024;

const SIDECAR_FILE_PREFIX = "local_";
const SIDECAR_FILE_SUFFIX = ".json";

export const MAX_SIDECAR_ID_CHARS =
  HistoricalParseWorkerLimits.maxShortTextLength;

const claudeDesktopSidecarSchema = z.object({
  sessionId: z.string().min(1).max(MAX_SIDECAR_ID_CHARS),
  cliSessionId: z.string().min(1).max(MAX_SIDECAR_ID_CHARS),
  title: z.string().optional(),
  scheduledTaskId: z.string().max(MAX_SIDECAR_ID_CHARS).optional(),
  isArchived: z.boolean().optional(),
  lastActivityAt: z.number().optional(),
});

type IndexedOrigin = {
  origin: ClaudeDesktopOrigin;
  lastActivityAt: number;
  mtimeMs: number;
  size: number;
  filePath: string;
};

export type ClaudeDesktopOriginIndex = {
  readonly enabled: boolean;
  lookup(cliSessionId: string): ClaudeDesktopOrigin | null;
  mtimeFor(cliSessionId: string): number | null;
  refresh(): Promise<void>;
};

export function getClaudeDesktopSessionsDir(): string | null {
  const override = process.env[CLAUDE_DESKTOP_SESSIONS_HOME_ENV];
  if (override) {
    return override;
  }
  if (process.platform !== "darwin") {
    return null;
  }
  return path.join(
    os.homedir(),
    "Library",
    "Application Support",
    "Claude",
    "claude-code-sessions"
  );
}

export function createClaudeDesktopOriginIndex(
  options: {
    sessionsDir?: string | null;
    ttlMs?: number;
    now?: () => number;
    onScan?: () => void;
  } = {}
): ClaudeDesktopOriginIndex {
  const sessionsDir =
    options.sessionsDir === undefined
      ? getClaudeDesktopSessionsDir()
      : options.sessionsDir;
  const ttlMs = options.ttlMs ?? REFRESH_TTL_MS;
  const now = options.now ?? Date.now;
  const onScan = options.onScan;
  let decoded = new Map<string, MemoizedOrigin>();
  let entries: Map<string, IndexedOrigin> | null = null;
  let treeShape: TreeShape = EMPTY_TREE_SHAPE;
  let builtAtMs = 0;
  let batchDriven = false;
  const adopt = (built: OriginIndexBuild): Map<string, IndexedOrigin> => {
    entries = built.index;
    decoded = built.decoded;
    treeShape = built.treeShape;
    builtAtMs = now();
    return built.index;
  };
  const snapshot = (cliSessionId: string): Map<string, IndexedOrigin> => {
    if (sessionsDir === null) {
      return EMPTY_INDEX;
    }
    if (entries === null) {
      return adopt(buildOriginIndex(sessionsDir, decoded, onScan));
    }
    if (batchDriven || !staleForCliSession(entries, treeShape, cliSessionId)) {
      return entries;
    }
    return adopt(buildOriginIndex(sessionsDir, decoded, onScan));
  };
  return {
    enabled: sessionsDir !== null,
    lookup: (cliSessionId: string) =>
      snapshot(cliSessionId).get(cliSessionId)?.origin ?? null,
    mtimeFor: (cliSessionId: string) =>
      snapshot(cliSessionId).get(cliSessionId)?.mtimeMs ?? null,
    refresh: async (): Promise<void> => {
      batchDriven = true;
      if (sessionsDir === null || now() - builtAtMs < ttlMs) {
        return;
      }
      adopt(await buildOriginIndexCooperatively(sessionsDir, decoded, onScan));
    },
  };
}

function staleForCliSession(
  entries: ReadonlyMap<string, IndexedOrigin>,
  treeShape: TreeShape,
  cliSessionId: string
): boolean {
  const entry = entries.get(cliSessionId);
  if (entry && fileIdentityMoved(entry)) {
    return true;
  }
  return fingerprintDirs(treeShape.dirs) !== treeShape.fingerprint;
}

function fileIdentityMoved(entry: IndexedOrigin): boolean {
  try {
    const stat = statSync(entry.filePath);
    return stat.mtimeMs !== entry.mtimeMs || stat.size !== entry.size;
  } catch {
    return true;
  }
}

const EMPTY_INDEX: Map<string, IndexedOrigin> = new Map();

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function scanSidecarTree(sessionsDir: string): SidecarScan {
  const files: string[] = [];
  const dirs: string[] = [sessionsDir];
  for (const orgId of safeReaddir(sessionsDir)) {
    const orgDir = path.join(sessionsDir, orgId);
    dirs.push(orgDir);
    for (const userId of safeReaddir(orgDir)) {
      const userDir = path.join(orgDir, userId);
      dirs.push(userDir);
      for (const fileName of safeReaddir(userDir)) {
        if (files.length >= MAX_SIDECAR_FILES) {
          return { files, treeShape: shapeOf(dirs) };
        }
        if (
          fileName.startsWith(SIDECAR_FILE_PREFIX) &&
          fileName.endsWith(SIDECAR_FILE_SUFFIX)
        ) {
          files.push(path.join(userDir, fileName));
        }
      }
    }
  }
  return { files, treeShape: shapeOf(dirs) };
}

function buildOriginIndex(
  sessionsDir: string,
  memo: ReadonlyMap<string, MemoizedOrigin>,
  onScan: (() => void) | undefined
): OriginIndexBuild {
  onScan?.();
  const scan = scanSidecarTree(sessionsDir);
  const build = startBuild(memo, scan.treeShape);
  for (const filePath of scan.files) {
    admitOriginFile(build, filePath);
  }
  return build;
}

async function buildOriginIndexCooperatively(
  sessionsDir: string,
  memo: ReadonlyMap<string, MemoizedOrigin>,
  onScan: (() => void) | undefined
): Promise<OriginIndexBuild> {
  onScan?.();
  const scan = scanSidecarTree(sessionsDir);
  const build = startBuild(memo, scan.treeShape);
  let sinceYield = 0;
  for (const filePath of scan.files) {
    if (++sinceYield >= REFRESH_YIELD_EVERY) {
      sinceYield = 0;
      await yieldToEventLoop();
    }
    admitOriginFile(build, filePath);
  }
  return build;
}

type MemoizedOrigin = {
  mtimeMs: number;
  size: number;
  indexed: { cliSessionId: string; indexed: IndexedOrigin } | null;
};

type OriginIndexBuild = {
  index: Map<string, IndexedOrigin>;
  decoded: Map<string, MemoizedOrigin>;
  previous: ReadonlyMap<string, MemoizedOrigin>;
  treeShape: TreeShape;
};

type SidecarScan = { files: string[]; treeShape: TreeShape };

type TreeShape = { dirs: readonly string[]; fingerprint: string };

const EMPTY_TREE_SHAPE: TreeShape = { dirs: [], fingerprint: "" };

const TREE_SHAPE_DELIM = String.fromCharCode(0);

function shapeOf(dirs: readonly string[]): TreeShape {
  return { dirs, fingerprint: fingerprintDirs(dirs) };
}

function fingerprintDirs(dirs: readonly string[]): string {
  const parts: string[] = [];
  for (const dir of dirs) {
    let mtimeMs = -1;
    try {
      mtimeMs = statSync(dir).mtimeMs;
    } catch {}
    parts.push(`${dir}${TREE_SHAPE_DELIM}${mtimeMs}`);
  }
  return parts.join(TREE_SHAPE_DELIM);
}

function startBuild(
  memo: ReadonlyMap<string, MemoizedOrigin>,
  treeShape: TreeShape
): OriginIndexBuild {
  return { index: new Map(), decoded: new Map(), previous: memo, treeShape };
}

function admitOriginFile(build: OriginIndexBuild, filePath: string): void {
  let mtimeMs: number;
  let size: number;
  try {
    const stat = statSync(filePath);
    mtimeMs = stat.mtimeMs;
    size = stat.size;
  } catch {
    return;
  }
  const memoized = build.previous.get(filePath);
  const decoded =
    memoized && memoized.mtimeMs === mtimeMs && memoized.size === size
      ? memoized.indexed
      : decodeAdmissibleFile(filePath, mtimeMs, size);
  build.decoded.set(filePath, { mtimeMs, size, indexed: decoded });
  if (decoded === null) {
    return;
  }
  build.index.set(
    decoded.cliSessionId,
    pickNewer(build.index.get(decoded.cliSessionId), decoded.indexed)
  );
}

function pickNewer(
  incumbent: IndexedOrigin | undefined,
  candidate: IndexedOrigin
): IndexedOrigin {
  if (!incumbent) {
    return candidate;
  }
  if (candidate.lastActivityAt !== incumbent.lastActivityAt) {
    return candidate.lastActivityAt > incumbent.lastActivityAt
      ? candidate
      : incumbent;
  }
  if (candidate.mtimeMs !== incumbent.mtimeMs) {
    return candidate.mtimeMs > incumbent.mtimeMs ? candidate : incumbent;
  }
  return originOrderKey(candidate.origin) > originOrderKey(incumbent.origin)
    ? candidate
    : incumbent;
}

function originOrderKey(origin: ClaudeDesktopOrigin): string {
  return [
    origin.sessionId,
    origin.title ?? "",
    origin.scheduledTaskId ?? "",
    origin.archived ? "1" : "0",
  ].join(TREE_SHAPE_DELIM);
}

function decodeAdmissibleFile(
  filePath: string,
  mtimeMs: number,
  size: number
): { cliSessionId: string; indexed: IndexedOrigin } | null {
  if (size > MAX_SIDECAR_BYTES) {
    return null;
  }
  return readOriginFile(filePath, mtimeMs, size);
}

function readOriginFile(
  filePath: string,
  mtimeMs: number,
  size: number
): { cliSessionId: string; indexed: IndexedOrigin } | null {
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = claudeDesktopSidecarSchema.safeParse(json);
  if (!parsed.success) {
    return null;
  }
  const sidecar = parsed.data;
  return {
    cliSessionId: sidecar.cliSessionId,
    indexed: {
      origin: {
        sessionId: sidecar.sessionId,
        title: boundedTitle(sidecar.title),
        scheduledTaskId: sidecar.scheduledTaskId?.trim() || null,
        archived: sidecar.isArchived === true,
      },
      lastActivityAt: sidecar.lastActivityAt ?? 0,
      mtimeMs,
      size,
      filePath,
    },
  };
}

function boundedTitle(title: string | undefined): string | null {
  const trimmed = title?.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed.slice(0, MAX_METADATA_STRING_CHARS);
}
