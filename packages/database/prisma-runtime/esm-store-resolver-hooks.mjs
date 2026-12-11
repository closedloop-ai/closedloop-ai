import { readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const BARE_SPECIFIER = /^(@[^/]+\/[^/]+|[^./@][^/]*)(\/.*)?$/;
const LEADING_MAJOR = /(\d+)/;
const RESOLUTION_ANCHOR = "__esm-store-resolver-anchor.mjs";

/** @type {Array<{ dir: string, name: string, major: number, version: string }>} */
let storeEntries = [];
/** @type {Map<string, Record<string, unknown> | null>} */
const manifestByDir = new Map();

/**
 * @param {{ storeDirs: string[] }} data
 */
export function initialize({ storeDirs }) {
  storeEntries = storeDirs.flatMap((dir) => {
    const entry = path.basename(path.dirname(dir));
    const versionAt = entry.indexOf("@", 1);
    if (versionAt === -1) {
      return [];
    }
    const version = entry.slice(versionAt + 1).split("_")[0] ?? "";
    const major = Number.parseInt(version, 10);
    if (Number.isNaN(major)) {
      return [];
    }
    return [
      {
        dir,
        name: entry.slice(0, versionAt).replace("+", "/"),
        major,
        version,
      },
    ];
  });
}

/**
 * @param {string} specifier
 * @param {{ parentURL?: string, conditions: string[], importAttributes: object }} context
 * @param {(specifier: string, context?: object) => { url: string }} nextResolve
 */
export function resolve(specifier, context, nextResolve) {
  const match = BARE_SPECIFIER.exec(specifier);
  if (
    !match ||
    context.conditions.includes("require") ||
    isBuiltin(specifier) ||
    URL.canParse(specifier) ||
    !context.parentURL?.startsWith("file:")
  ) {
    return nextResolve(specifier, context);
  }

  const packageName = match[1];
  const candidates = storeEntries.filter((entry) => entry.name === packageName);
  if (candidates.length === 0) {
    return nextResolve(specifier, context);
  }

  const declaredMajor = declaredDependencyMajor(
    fileURLToPath(context.parentURL),
    packageName
  );
  const preferred = candidates.filter((entry) => entry.major === declaredMajor);
  const fromStore = (entries) =>
    resolveFromAny(entries, specifier, context, nextResolve);

  const declared = fromStore(preferred);
  if (declared) {
    return declared;
  }
  try {
    return nextResolve(specifier, context);
  } catch (error) {
    const fallback = fromStore(candidates);
    if (fallback) {
      return fallback;
    }
    throw error;
  }
}

function resolveFromAny(entries, specifier, context, nextResolve) {
  const ordered = [...entries].sort((a, b) =>
    compareVersionsDesc(a.version, b.version)
  );
  for (const entry of ordered) {
    const anchor = pathToFileURL(path.join(entry.dir, RESOLUTION_ANCHOR)).href;
    try {
      return nextResolve(specifier, { ...context, parentURL: anchor });
    } catch {}
  }
  return null;
}

function declaredDependencyMajor(importerPath, packageName) {
  const manifest = nearestManifest(path.dirname(importerPath));
  if (!manifest) {
    return null;
  }
  const range =
    manifest.dependencies?.[packageName] ??
    manifest.optionalDependencies?.[packageName] ??
    manifest.peerDependencies?.[packageName];
  const major = LEADING_MAJOR.exec(range ?? "");
  return major ? Number.parseInt(major[1], 10) : null;
}

function nearestManifest(dir) {
  if (manifestByDir.has(dir)) {
    return manifestByDir.get(dir) ?? null;
  }
  const parent = path.dirname(dir);
  const manifest =
    readManifest(dir) ?? (parent === dir ? null : nearestManifest(parent));
  manifestByDir.set(dir, manifest);
  return manifest;
}

function readManifest(dir) {
  try {
    const manifest = JSON.parse(
      readFileSync(path.join(dir, "package.json"), "utf8")
    );
    return typeof manifest?.name === "string" ? manifest : null;
  } catch {
    return null;
  }
}

function compareVersionsDesc(a, b) {
  const partsA = a.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const partsB = b.split(".").map((part) => Number.parseInt(part, 10) || 0);
  for (let index = 0; index < 3; index += 1) {
    const difference = (partsB[index] ?? 0) - (partsA[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}
