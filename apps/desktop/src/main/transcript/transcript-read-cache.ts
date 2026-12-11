import { createHash, randomUUID } from "node:crypto";
import {
  createReadStream,
  createWriteStream,
  existsSync,
  realpathSync,
  statSync,
} from "node:fs";
import { mkdir, readdir, rename, rm, stat, utimes } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import { validateOutboundUrlForSurface } from "../../server/outbound-url-policy.js";

const CACHE_DIR_NAME = "transcript-cache";

export const TRANSCRIPT_APP_PATH_PREFIX = "/transcripts/";

const CACHE_FILE_RE = /^[a-f0-9]{64}\.jsonl$/;
const RAW_SHA256_RE = /^[a-f0-9]{64}$/;
const TEMP_FILE_RE = /^\.tmp-[0-9a-f-]+\.jsonl$/;

export const DEFAULT_TRANSCRIPT_CACHE_MAX_TOTAL_BYTES = 512 * 1024 * 1024;
export const DEFAULT_TRANSCRIPT_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_TRANSCRIPT_CACHE_TEMP_GRACE_MS = 60 * 60 * 1000;

export function resolveTranscriptCacheDir(userDataDir: string): string {
  return path.join(userDataDir, CACHE_DIR_NAME);
}

export async function purgeTranscriptCache(cacheDir: string): Promise<void> {
  await rm(cacheDir, { recursive: true, force: true }).catch(() => undefined);
}

export function isValidRawSha256(value: string): boolean {
  return RAW_SHA256_RE.test(value);
}

function transcriptCacheFileName(rawSha256: string): string {
  return `${rawSha256}.jsonl`;
}

export function buildTranscriptAppUrl(rawSha256: string): string {
  return `app://renderer${TRANSCRIPT_APP_PATH_PREFIX}${transcriptCacheFileName(
    rawSha256
  )}`;
}

export function transcriptCacheFileFromPathname(
  pathname: string
): string | null {
  if (!pathname.startsWith(TRANSCRIPT_APP_PATH_PREFIX)) {
    return null;
  }
  const name = pathname.slice(TRANSCRIPT_APP_PATH_PREFIX.length);
  return CACHE_FILE_RE.test(name) ? name : null;
}

export type TranscriptFetch = (
  url: string,
  init?: { signal?: AbortSignal; redirect?: "error" }
) => Promise<Response>;

export type EnsureTranscriptCachedInput = {
  cacheDir: string;
  rawSha256: string;
  signedUrl: string;
  fetchImpl: TranscriptFetch;
  signal?: AbortSignal;
  now?: number;
};

async function touchCacheEntry(filePath: string, nowMs: number): Promise<void> {
  const accessedAtSeconds = nowMs / 1000;
  await utimes(filePath, accessedAtSeconds, accessedAtSeconds).catch(
    () => undefined
  );
}

export async function ensureTranscriptCached(
  input: EnsureTranscriptCachedInput
): Promise<string> {
  if (!isValidRawSha256(input.rawSha256)) {
    throw new Error("Transcript archive identity is malformed.");
  }
  const filePath = path.join(
    input.cacheDir,
    transcriptCacheFileName(input.rawSha256)
  );
  if (existsSync(filePath)) {
    await touchCacheEntry(filePath, input.now ?? Date.now());
    return filePath;
  }

  const policyDecision = validateOutboundUrlForSurface(
    "loop_attachment_download",
    input.signedUrl
  );
  if (!policyDecision.allowed) {
    throw new Error(
      `Transcript download URL denied (${policyDecision.diagnostics.reason}).`
    );
  }

  await mkdir(input.cacheDir, { recursive: true });
  const response = await input.fetchImpl(input.signedUrl, {
    redirect: "error",
    ...(input.signal ? { signal: input.signal } : {}),
  });
  if (!(response.ok && response.body)) {
    throw new Error(`Failed to fetch transcript (HTTP ${response.status}).`);
  }

  const tempPath = path.join(input.cacheDir, `.tmp-${randomUUID()}.jsonl`);
  try {
    await pipeline(
      Readable.fromWeb(response.body as unknown as NodeWebReadableStream),
      createWriteStream(tempPath)
    );
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
  await rename(tempPath, filePath);
  return filePath;
}

export function statLocalTranscriptSize(sourcePath: string): number | null {
  try {
    const stats = statSync(sourcePath);
    return stats.isFile() ? stats.size : null;
  } catch {
    return null;
  }
}

export type StageLocalTranscriptInput = {
  cacheDir: string;
  sourcePath: string;
  signal?: AbortSignal;
  now?: number;
};

export async function stageLocalTranscript(
  input: StageLocalTranscriptInput
): Promise<{ url: string; rawSha256: string }> {
  await mkdir(input.cacheDir, { recursive: true });
  const tempPath = path.join(input.cacheDir, `.tmp-${randomUUID()}.jsonl`);
  const hash = createHash("sha256");
  try {
    const source = createReadStream(input.sourcePath, {
      ...(input.signal ? { signal: input.signal } : {}),
    });
    source.on("data", (chunk) => hash.update(chunk));
    await pipeline(source, createWriteStream(tempPath));
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
  const rawSha256 = hash.digest("hex");
  const filePath = path.join(
    input.cacheDir,
    transcriptCacheFileName(rawSha256)
  );
  if (existsSync(filePath)) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    await touchCacheEntry(filePath, input.now ?? Date.now());
  } else {
    await rename(tempPath, filePath);
  }
  return { url: buildTranscriptAppUrl(rawSha256), rawSha256 };
}

export type EvictTranscriptCacheInput = {
  cacheDir: string;
  maxTotalBytes: number;
  maxAgeMs: number;
  now: number;
  tempGraceMs?: number;
  protectedSha256?: string;
};

type CacheEntry = { file: string; size: number; mtimeMs: number };

async function collectCacheEntries(
  cacheDir: string,
  names: string[]
): Promise<CacheEntry[]> {
  const entries: CacheEntry[] = [];
  for (const name of names) {
    if (!CACHE_FILE_RE.test(name)) {
      continue;
    }
    try {
      const file = path.join(cacheDir, name);
      const stats = await stat(file);
      entries.push({ file, size: stats.size, mtimeMs: stats.mtimeMs });
    } catch {}
  }
  return entries;
}

async function sweepStaleTempFiles(
  cacheDir: string,
  names: string[],
  now: number,
  graceMs: number
): Promise<void> {
  const stale: string[] = [];
  for (const name of names) {
    if (!TEMP_FILE_RE.test(name)) {
      continue;
    }
    try {
      const file = path.join(cacheDir, name);
      const stats = await stat(file);
      if (now - stats.mtimeMs > graceMs) {
        stale.push(file);
      }
    } catch {}
  }
  await Promise.all(
    stale.map((file) => rm(file, { force: true }).catch(() => undefined))
  );
}

export async function evictTranscriptCache(
  input: EvictTranscriptCacheInput
): Promise<void> {
  let names: string[];
  try {
    names = await readdir(input.cacheDir);
  } catch {
    return;
  }

  await sweepStaleTempFiles(
    input.cacheDir,
    names,
    input.now,
    input.tempGraceMs ?? DEFAULT_TRANSCRIPT_CACHE_TEMP_GRACE_MS
  );
  const allEntries = await collectCacheEntries(input.cacheDir, names);
  const protectedFile = input.protectedSha256
    ? path.join(input.cacheDir, transcriptCacheFileName(input.protectedSha256))
    : null;
  const entries = protectedFile
    ? allEntries.filter((entry) => entry.file !== protectedFile)
    : allEntries;
  const protectedSize = protectedFile
    ? (allEntries.find((entry) => entry.file === protectedFile)?.size ?? 0)
    : 0;

  let live = entries;
  const expired = entries.filter(
    (entry) => input.now - entry.mtimeMs > input.maxAgeMs
  );
  if (expired.length > 0) {
    await Promise.all(
      expired.map((entry) =>
        rm(entry.file, { force: true }).catch(() => undefined)
      )
    );
    const expiredFiles = new Set(expired.map((entry) => entry.file));
    live = entries.filter((entry) => !expiredFiles.has(entry.file));
  }

  let total = live.reduce((sum, entry) => sum + entry.size, 0) + protectedSize;
  if (total <= input.maxTotalBytes) {
    return;
  }
  const byOldest = [...live].sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const entry of byOldest) {
    if (total <= input.maxTotalBytes) {
      break;
    }
    await rm(entry.file, { force: true }).catch(() => undefined);
    total -= entry.size;
  }
}

function isPathInside(candidate: string, root: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative === "" || !(relative.startsWith("..") || path.isAbsolute(relative))
  );
}

export function resolveCachedTranscriptFile(
  cacheDir: string,
  pathname: string
): { filePath: string; size: number } | null {
  const fileName = transcriptCacheFileFromPathname(pathname);
  if (!fileName) {
    return null;
  }
  const filePath = path.join(cacheDir, fileName);
  if (!existsSync(filePath)) {
    return null;
  }
  try {
    const realRoot = realpathSync(cacheDir);
    const realFile = realpathSync(filePath);
    const stats = statSync(realFile);
    if (!(stats.isFile() && isPathInside(realFile, realRoot))) {
      return null;
    }
    return { filePath: realFile, size: stats.size };
  } catch {
    return null;
  }
}
