import { AsyncLocalStorage } from "node:async_hooks";
import { execFile, execFileSync } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { access, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { BinaryResolveSource } from "../shared/cli-binary-tools.js";
import {
  claudeDesktopBundleRoot,
  discoverBundledClaudeBinaries,
} from "./claude-desktop-bundle.js";

const execFileAsync = promisify(execFile);

export function expandTildes(rawPath: string): string {
  const home = os.homedir();
  return rawPath
    .split(":")
    .map((seg) =>
      seg === "~" ? home : seg.startsWith("~/") ? home + seg.slice(1) : seg
    )
    .join(":");
}

const PATH_SENTINEL_START = "__CLPATH_START__";
const PATH_SENTINEL_END = "__CLPATH_END__";

type ShellPathCacheSlot = {
  cachedShellPath: string | null;
  cachedShellPathPromise: Promise<string> | null;
  generation: number;
};

const globalShellPathCache: ShellPathCacheSlot = {
  cachedShellPath: null,
  cachedShellPathPromise: null,
  generation: 0,
};

type ShellPathTestContext = ShellPathCacheSlot & {
  pathOverride?: string;
  env?: NodeJS.ProcessEnv;
  shell?: string;
};
const testShellPathContext =
  new AsyncLocalStorage<ShellPathTestContext | null>();

function activeTestContext(): ShellPathTestContext | null {
  return testShellPathContext.getStore() ?? null;
}

function shellPathEnv(): NodeJS.ProcessEnv {
  return activeTestContext()?.env ?? process.env;
}

function configuredShell(env: NodeJS.ProcessEnv): string {
  return activeTestContext()?.shell ?? env.SHELL ?? "/bin/zsh";
}

function shellPathFallback(env: NodeJS.ProcessEnv): string {
  return expandTildes(`${env.PATH ?? ""}:/opt/homebrew/bin:/usr/local/bin`);
}

function shellPathCommand(): string {
  return `echo ${PATH_SENTINEL_START}\${PATH}${PATH_SENTINEL_END}`;
}

const SHELL_PATH_TIMEOUT_MS = 5000;

const SHELL_ARG_VARIANTS: readonly string[][] = [["-ilc"], ["-lc"]];

async function resolveShellPathFromShell(
  env: NodeJS.ProcessEnv
): Promise<string> {
  const shell = configuredShell(env);
  const command = shellPathCommand();
  for (const args of SHELL_ARG_VARIANTS) {
    try {
      const { stdout } = await execFileAsync(shell, [...args, command], {
        timeout: SHELL_PATH_TIMEOUT_MS,
        env: sanitizeSpawnEnv(env),
      });
      const resolved = expandTildes(extractPathFromOutput(stdout));
      if (resolved.trim().length > 0) {
        return resolved;
      }
    } catch {}
  }
  return shellPathFallback(env);
}

function resolveShellPathFromShellSync(env: NodeJS.ProcessEnv): string {
  const shell = configuredShell(env);
  const command = shellPathCommand();
  for (const args of SHELL_ARG_VARIANTS) {
    try {
      const stdout = execFileSync(shell, [...args, command], {
        timeout: SHELL_PATH_TIMEOUT_MS,
        env: sanitizeSpawnEnv(env),
        encoding: "utf8",
      });
      const resolved = expandTildes(extractPathFromOutput(stdout));
      if (resolved.trim().length > 0) {
        return resolved;
      }
    } catch {}
  }
  return shellPathFallback(env);
}

export async function getShellPath(): Promise<string> {
  const testContext = activeTestContext();
  if (testContext?.pathOverride !== undefined) {
    return testContext.pathOverride;
  }

  const slot = testContext ?? globalShellPathCache;
  if (slot.cachedShellPath !== null) {
    return slot.cachedShellPath;
  }
  if (slot.cachedShellPathPromise !== null) {
    return await slot.cachedShellPathPromise;
  }
  return await resolveIntoShellPathCache(slot, shellPathEnv());
}

export function getShellPathSync(): string {
  const testContext = activeTestContext();
  if (testContext?.pathOverride !== undefined) {
    return testContext.pathOverride;
  }

  const slot = testContext ?? globalShellPathCache;
  if (slot.cachedShellPath !== null) {
    return slot.cachedShellPath;
  }
  return adoptShellPath(slot, resolveShellPathFromShellSync(shellPathEnv()));
}

function sanitizeSpawnEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy = { ...env };
  delete copy.npm_config_prefix;
  delete copy.NPM_CONFIG_PREFIX;
  return copy;
}

export function extractPathFromOutput(stdout: string): string {
  const startIdx = stdout.indexOf(PATH_SENTINEL_START);
  const endIdx = stdout.indexOf(PATH_SENTINEL_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    return stdout.slice(startIdx + PATH_SENTINEL_START.length, endIdx);
  }
  const lines = stdout.split("\n").filter((l) => l.trim().length > 0);
  return lines.at(-1)?.trim() ?? "";
}

export async function getShellEnv(
  extra?: Record<string, string>
): Promise<Record<string, string>> {
  const shellPath = await getShellPath();
  const env = shellPathEnv();
  return {
    ...(sanitizeSpawnEnv(env) as Record<string, string>),
    PATH: shellPath,
    ...extra,
  };
}

function clearShellPathSlot(slot: ShellPathCacheSlot): void {
  slot.generation += 1;
  slot.cachedShellPath = null;
  slot.cachedShellPathPromise = null;
}

function adoptShellPath(slot: ShellPathCacheSlot, shellPath: string): string {
  slot.generation += 1;
  slot.cachedShellPath = shellPath;
  return shellPath;
}

function resetActiveShellPathCache(): void {
  clearShellPathSlot(activeTestContext() ?? globalShellPathCache);
}

export function resetShellPathCache(): void {
  clearShellPathSlot(globalShellPathCache);
  const testContext = activeTestContext();
  if (testContext !== null) {
    clearShellPathSlot(testContext);
  }
  testShellPathContext.enterWith(null);
}

export function resetShellPathCacheOnlyForTest(): void {
  resetActiveShellPathCache();
}

export function setShellPathForTest(): void {
  const testContext = activeTestContext();
  const shellPath = testContext?.env?.PATH ?? process.env.PATH ?? "";
  if (testContext === null) {
    testShellPathContext.enterWith({
      pathOverride: shellPath,
      cachedShellPath: shellPath,
      cachedShellPathPromise: Promise.resolve(shellPath),
      generation: 0,
    });
  } else {
    testContext.pathOverride = shellPath;
    adoptShellPath(testContext, shellPath);
  }
  adoptShellPath(globalShellPathCache, shellPath);
}

export function withShellPathEnvForTest<T>(
  env: NodeJS.ProcessEnv,
  fn: () => T
): T {
  return testShellPathContext.run(
    {
      env,
      shell: env.SHELL,
      cachedShellPath: null,
      cachedShellPathPromise: null,
      generation: 0,
    },
    fn
  );
}

export async function resolveExecutablesOnPath(
  binary: string,
  searchPath: string
): Promise<string[]> {
  const segments = searchPath
    .split(path.delimiter)
    .map((segment) => segment.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const hits: string[] = [];
  for (const segment of segments) {
    const candidate = path.join(segment, binary);
    if (seen.has(candidate)) {
      continue;
    }
    seen.add(candidate);
    if (await isExecutableFile(candidate)) {
      hits.push(candidate);
    }
  }
  return hits;
}

export function resolveExecutablesOnPathSync(
  binary: string,
  searchPath: string
): string[] {
  const segments = searchPath
    .split(path.delimiter)
    .map((segment) => segment.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const hits: string[] = [];
  for (const segment of segments) {
    const candidate = path.join(segment, binary);
    if (seen.has(candidate)) {
      continue;
    }
    seen.add(candidate);
    if (isExecutableFileSync(candidate)) {
      hits.push(candidate);
    }
  }
  return hits;
}

export type BinaryName =
  | "claude"
  | "codex"
  | "cursor"
  | "opencode"
  | "grok"
  | "python3"
  | "git"
  | "rtk"
  | "npm"
  | "ccr";

export type BinaryResolveResult = {
  path: string;
  source: BinaryResolveSource;
};

export function isResolvedOnHost(source: BinaryResolveSource): boolean {
  return source === "path" || source === "known_location";
}

const KNOWN_BINARY_LOCATIONS: Partial<Record<BinaryName, string[]>> = {
  claude: [
    "~/.claude/local/claude",
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
    "~/.bun/bin/claude",
    "~/.volta/bin/claude",
    "~/.local/bin/claude",
    "/snap/bin/claude",
  ],
  git: ["/usr/bin/git", "/usr/local/bin/git", "/opt/homebrew/bin/git"],
  codex: [
    "~/.volta/bin/codex",
    "/opt/homebrew/bin/codex",
    "/usr/local/bin/codex",
    "~/.bun/bin/codex",
    "~/.local/bin/codex",
  ],
  python3: [
    "/usr/bin/python3",
    "/usr/local/bin/python3",
    "/opt/homebrew/bin/python3",
    "~/.local/bin/python3",
  ],
};

let knownLocationsOverrideForTest: Partial<
  Record<BinaryName, string[]>
> | null = null;

/**
 * @internal Test-only. Override `KNOWN_BINARY_LOCATIONS` per-binary so a test
 * can exercise the known-location tier against a fake path (or assert the tier
 * is skipped with `[]`) without the host's real installs leaking in. Pass
 * `null` to restore defaults.
 */
export function _setKnownBinaryLocationsForResolverTest(
  override: Partial<Record<BinaryName, string[]>> | null
): void {
  knownLocationsOverrideForTest = override;
}

function knownInstallLocations(logicalName: BinaryName): string[] {
  return [
    ...(KNOWN_BINARY_LOCATIONS[logicalName] ?? []),
    ...dynamicLocationsFor(logicalName),
  ];
}

function dynamicLocationsFor(logicalName: BinaryName): string[] {
  return DYNAMIC_KNOWN_LOCATION_PROBES[logicalName]?.() ?? [];
}

function knownLocationsForResolver(logicalName: BinaryName): string[] {
  if (knownLocationsOverrideForTest !== null) {
    return [
      ...(knownLocationsOverrideForTest[logicalName] ?? []),
      ...dynamicLocationsFor(logicalName),
    ];
  }
  return knownInstallLocations(logicalName);
}

async function isExecutableFile(candidate: string): Promise<boolean> {
  try {
    const stats = await stat(candidate);
    if (!stats.isFile()) {
      return false;
    }
    await access(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function isExecutableFileSync(candidate: string): boolean {
  try {
    if (!statSync(candidate).isFile()) {
      return false;
    }
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function resolveFromKnownLocations(
  logicalName: BinaryName
): Promise<string | null> {
  for (const loc of knownLocationsForResolver(logicalName)) {
    const candidate = expandTildes(loc);
    if (await isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

function resolveFromKnownLocationsSync(logicalName: BinaryName): string | null {
  for (const loc of knownLocationsForResolver(logicalName)) {
    const candidate = expandTildes(loc);
    if (isExecutableFileSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export async function resolveBinaryFromLoginShell(
  logicalName: BinaryName,
  override?: string
): Promise<BinaryResolveResult> {
  if (override) {
    try {
      await access(override, constants.X_OK);
      return { path: override, source: "override" };
    } catch {
      return { path: override, source: "override_invalid" };
    }
  }

  const shellPath = await getShellPath();
  const matches = await resolveExecutablesOnPath(logicalName, shellPath);
  if (matches.length > 0) {
    return { path: matches[0], source: "path" };
  }

  const knownHit = await resolveFromKnownLocations(logicalName);
  if (knownHit !== null) {
    return { path: knownHit, source: "known_location" };
  }

  return { path: logicalName, source: "fallback" };
}

export function resolveBinaryFromLoginShellSync(
  logicalName: BinaryName,
  override?: string
): BinaryResolveResult {
  if (override) {
    try {
      accessSync(override, constants.X_OK);
      return { path: override, source: "override" };
    } catch {
      return { path: override, source: "override_invalid" };
    }
  }

  const shellPath = getShellPathSync();
  const matches = resolveExecutablesOnPathSync(logicalName, shellPath);
  if (matches.length > 0) {
    return { path: matches[0], source: "path" };
  }

  const knownHit = resolveFromKnownLocationsSync(logicalName);
  if (knownHit !== null) {
    return { path: knownHit, source: "known_location" };
  }

  return { path: logicalName, source: "fallback" };
}

async function resolveIntoShellPathCache(
  slot: ShellPathCacheSlot,
  env: NodeJS.ProcessEnv
): Promise<string> {
  const generation = slot.generation;
  const publishing = (async (): Promise<string> => {
    const resolved = await resolveShellPathFromShell(env);
    if (slot.generation !== generation) {
      return resolved;
    }
    slot.cachedShellPath = resolved;
    return resolved;
  })();
  slot.cachedShellPathPromise = publishing;
  try {
    return await publishing;
  } finally {
    if (slot.cachedShellPathPromise === publishing) {
      slot.cachedShellPathPromise = null;
    }
  }
}

type ClaudeDesktopHost = { platform: NodeJS.Platform; homeDir: string };

let claudeDesktopHostOverrideForTest: ClaudeDesktopHost | null = null;

/**
 * @internal Test-only. Substitutes the two HOST INPUTS the probe reads —
 * platform and home dir — rather than the already-resolved root, so a test
 * still executes the production `claudeDesktopBundleRoot` call below instead
 * of bypassing it. Overriding the root directly left that call unexecuted by
 * every test, which let the entire macOS path be replaced with `null` and the
 * suite stay green (ISS-7203 review). `null` restores production.
 *
 * Separate from `_setKnownBinaryLocationsForResolverTest`: that hook pins the
 * STATIC list, and this one opts the dynamic probe back in.
 */
export function _setClaudeDesktopHostForTest(
  host: ClaudeDesktopHost | null
): void {
  claudeDesktopHostOverrideForTest = host;
}

function claudeDesktopProbeRoot(): string | null {
  if (
    knownLocationsOverrideForTest !== null &&
    claudeDesktopHostOverrideForTest === null
  ) {
    return null;
  }
  const { platform, homeDir } = claudeDesktopHostOverrideForTest ?? {
    platform: process.platform,
    homeDir: os.homedir(),
  };
  return claudeDesktopBundleRoot(platform, homeDir);
}

function bundledClaudeLocations(): string[] {
  const root = claudeDesktopProbeRoot();
  if (root === null) {
    return [];
  }
  return discoverBundledClaudeBinaries(root);
}

const DYNAMIC_KNOWN_LOCATION_PROBES: Partial<
  Record<BinaryName, () => string[]>
> = {
  claude: bundledClaudeLocations,
};
