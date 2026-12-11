import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import path from "node:path";
import type {
  NormalizedDefinitionGitProvenance,
  NormalizedInvocationDefinitionEvidence,
} from "@repo/lib/harness/types";
import { getResolvedGitPathAsync } from "../../server/operations/binary-path-overrides.js";
import { isTccProtectedPath } from "../../shared/sandbox-policy.js";
import {
  getRemoteUrl,
  gitExec,
  listRemotes,
  normalizeRepoFullName,
} from "../enrichment/git-exec.js";

export const DEFINITION_GIT_TIMEOUT_MS = 5000;
export const DEFINITION_GIT_CACHE_TTL_MS = 60_000;
export const DEFINITION_GIT_CACHE_MAX_ENTRIES = 256;

const SHA1_OBJECT_ID_RE = /^[0-9a-f]{40}$/;
const SHA256_OBJECT_ID_RE = /^[0-9a-f]{64}$/;

export type DefinitionGitProvenanceDeps = {
  resolveGitPath?: () => Promise<string>;
  timeoutMs?: number;
  now?: () => number;
};

type CachedLookup = {
  expiresAt: number;
  lookup: Promise<NormalizedDefinitionGitProvenance | null>;
};

const lookupCache = new Map<string, CachedLookup>();

export async function attachDefinitionGitProvenance(
  evidence: readonly NormalizedInvocationDefinitionEvidence[],
  deps: DefinitionGitProvenanceDeps = {}
): Promise<NormalizedInvocationDefinitionEvidence[]> {
  if (evidence.length === 0) {
    return [];
  }
  let gitPath: string;
  try {
    gitPath = await (deps.resolveGitPath ?? getResolvedGitPathAsync)();
  } catch {
    return [...evidence];
  }
  const timeoutMs = deps.timeoutMs ?? DEFINITION_GIT_TIMEOUT_MS;
  const now = (deps.now ?? Date.now)();
  return await Promise.all(
    evidence.map(async (entry) => {
      const gitProvenance = await cachedLookup(
        `${gitPath}\0${entry.sourcePath}\0${rawContentKey(entry.content)}`,
        now,
        () =>
          resolveDefinitionGitProvenance(
            gitPath,
            entry.sourcePath,
            entry.content,
            timeoutMs
          )
      );
      return gitProvenance ? { ...entry, gitProvenance } : entry;
    })
  );
}

export function clearDefinitionGitProvenanceCache(): void {
  lookupCache.clear();
}

export async function resolveDefinitionGitProvenance(
  gitPath: string,
  sourcePath: string,
  content: string,
  timeoutMs: number = DEFINITION_GIT_TIMEOUT_MS
): Promise<NormalizedDefinitionGitProvenance | null> {
  try {
    const realSourcePath = realpathSync.native(sourcePath);
    const sourceDir = path.dirname(realSourcePath);
    if (isTccProtectedPath(sourceDir)) {
      return null;
    }
    const topLevel = await gitStdout(
      gitPath,
      ["rev-parse", "--show-toplevel"],
      sourceDir,
      timeoutMs
    );
    if (!topLevel) {
      return null;
    }
    const repositoryPath = repoRelativePath(
      realpathSync.native(topLevel),
      realSourcePath
    );
    if (!repositoryPath) {
      return null;
    }
    const headCommit = await gitStdout(
      gitPath,
      ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"],
      topLevel,
      timeoutMs
    );
    if (!headCommit) {
      return null;
    }
    const headBlob = await gitStdout(
      gitPath,
      ["rev-parse", "--verify", "--quiet", `${headCommit}:${repositoryPath}`],
      topLevel,
      timeoutMs
    );
    if (!(headBlob && headBlob === gitBlobId(content, headBlob))) {
      return null;
    }
    const repositoryCommit = await gitStdout(
      gitPath,
      [
        "--literal-pathspecs",
        "log",
        "-1",
        "--format=%H",
        headCommit,
        "--",
        repositoryPath,
      ],
      topLevel,
      timeoutMs
    );
    if (!repositoryCommit) {
      return null;
    }
    const remoteUrl = await repositoryRemoteUrl(gitPath, topLevel, timeoutMs);
    const repositoryFullName = remoteUrl
      ? normalizeRepoFullName(remoteUrl)
      : null;
    if (!repositoryFullName) {
      return null;
    }
    return { repositoryFullName, repositoryPath, repositoryCommit };
  } catch {
    return null;
  }
}

async function gitStdout(
  gitPath: string,
  args: string[],
  cwd: string,
  timeoutMs: number
): Promise<string | null> {
  const { stdout, exitCode } = await gitExec(gitPath, args, cwd, timeoutMs);
  if (exitCode !== 0) {
    return null;
  }
  return stdout.trim() || null;
}

function repoRelativePath(topLevel: string, filePath: string): string | null {
  const relative = path.relative(topLevel, filePath);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    return null;
  }
  return relative.split(path.sep).join("/");
}

function gitBlobId(content: string, objectIdLike: string): string | null {
  let algorithm: "sha1" | "sha256";
  if (SHA1_OBJECT_ID_RE.test(objectIdLike)) {
    algorithm = "sha1";
  } else if (SHA256_OBJECT_ID_RE.test(objectIdLike)) {
    algorithm = "sha256";
  } else {
    return null;
  }
  const bytes = Buffer.from(content, "utf8");
  return createHash(algorithm)
    .update(`blob ${bytes.byteLength}\0`)
    .update(bytes)
    .digest("hex");
}

function cachedLookup(
  key: string,
  now: number,
  resolve: () => Promise<NormalizedDefinitionGitProvenance | null>
): Promise<NormalizedDefinitionGitProvenance | null> {
  const cached = lookupCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.lookup;
  }
  lookupCache.delete(key);
  for (const [expiredKey, entry] of lookupCache) {
    if (entry.expiresAt <= now) {
      lookupCache.delete(expiredKey);
    }
  }
  while (lookupCache.size >= DEFINITION_GIT_CACHE_MAX_ENTRIES) {
    const oldest = lookupCache.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    lookupCache.delete(oldest);
  }
  const lookup = resolve();
  lookupCache.set(key, {
    expiresAt: now + DEFINITION_GIT_CACHE_TTL_MS,
    lookup,
  });
  return lookup;
}

async function repositoryRemoteUrl(
  gitPath: string,
  cwd: string,
  timeoutMs: number
): Promise<string | null> {
  const origin = await getRemoteUrl(gitPath, cwd, "origin", timeoutMs);
  if (origin) {
    return origin;
  }
  const remotes = await listRemotes(gitPath, cwd, timeoutMs);
  return (
    remotes.find((remote) => remote.name === "upstream")?.url ??
    remotes[0]?.url ??
    null
  );
}

function rawContentKey(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}
