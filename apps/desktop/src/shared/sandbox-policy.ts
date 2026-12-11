import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expandHomePath } from "./path-utils.js";
import {
  SANDBOX_REQUIRED_MESSAGE,
  SANDBOX_RISKY_ROOT_MESSAGE,
} from "./sandbox-messages.js";

export const TCC_PROTECTED_HOME_SUBDIRS: readonly string[] = [
  "Music",
  "Pictures",
  "Photos",
  "Movies",
  "Documents",
  "Downloads",
  "Desktop",
] as const;

export function tccProtectedDirectories(): string[] {
  const home = os.homedir();
  return TCC_PROTECTED_HOME_SUBDIRS.map((name) => path.join(home, name));
}

export function pathsEqualIgnoreCase(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export function isPathAtOrUnder(target: string, root: string): boolean {
  const targetLower = target.toLowerCase();
  const rootLower = root.toLowerCase();
  return (
    targetLower === rootLower ||
    targetLower.startsWith(`${rootLower}${path.sep}`)
  );
}

export function isTccProtectedBasename(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower.endsWith(".photoslibrary")) {
    return true;
  }
  return TCC_PROTECTED_HOME_SUBDIRS.some((dir) => dir.toLowerCase() === lower);
}

export function isTccProtectedDirectory(
  targetPath: string | null | undefined
): boolean {
  if (!targetPath) {
    return false;
  }
  const resolved = path.resolve(expandHomePath(targetPath));
  if (resolved.toLowerCase().endsWith(".photoslibrary")) {
    return true;
  }
  const home = os.homedir();
  const parent = path.dirname(resolved);
  if (parent !== home) {
    return false;
  }
  return isTccProtectedBasename(path.basename(resolved));
}

export function buildAllowedDirectories(
  rawSandbox: string | null | undefined
): string[] {
  const sandbox = normalizeScopePath(rawSandbox);
  return sandbox ? [sandbox] : [];
}

export function normalizeScopePath(
  value: string | null | undefined
): string | null {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  return path.resolve(expandHomePath(trimmed));
}

function canonicalizeScopePath(absolutePath: string): string {
  try {
    return fs.realpathSync.native(absolutePath);
  } catch {
    let probe = absolutePath;
    while (true) {
      const parent = path.dirname(probe);
      if (parent === probe) {
        return absolutePath;
      }
      if (fs.existsSync(parent)) {
        try {
          const canonicalParent = fs.realpathSync.native(parent);
          return path.join(
            canonicalParent,
            path.relative(parent, absolutePath)
          );
        } catch {
          return absolutePath;
        }
      }
      probe = parent;
    }
  }
}

export function isRiskyAllowedDirectory(
  value: string | null | undefined
): boolean {
  const scopedPath = normalizeScopePath(value);
  const canonicalPath = scopedPath ? canonicalizeScopePath(scopedPath) : null;
  const normalized =
    canonicalPath === "/" ? canonicalPath : canonicalPath?.replace(/\/+$/, "");
  if (!normalized) {
    return false;
  }
  if (
    tccProtectedDirectories().some((directory) =>
      isPathAtOrUnder(normalized, directory)
    )
  ) {
    return true;
  }
  if (normalized === "/" || normalized === expandHomePath("~")) {
    return true;
  }
  if (normalized === "/Users" || /^\/Users\/[^/]+$/.test(normalized)) {
    return true;
  }
  if (normalized === "/home" || /^\/home\/[^/]+$/.test(normalized)) {
    return true;
  }
  return ["/etc", "/private", "/usr", "/bin", "/sbin", "/var", "/System"].some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`)
  );
}

export function isBroadScopeRoot(value: string | null | undefined): boolean {
  if (!value) {
    return false;
  }
  const normalized = value === "/" ? value : value.replace(/\/+$/, "");
  if (!normalized) {
    return false;
  }
  if (normalized === "/") {
    return true;
  }
  return EXACT_SYSTEM_ROOTS.includes(normalized);
}

const EXACT_SYSTEM_ROOTS = [
  "/etc",
  "/private",
  "/usr",
  "/bin",
  "/sbin",
  "/var",
  "/System",
];

export function validateSandboxBaseDirectory(
  value: string | null | undefined
): string {
  const normalized = normalizeScopePath(value);
  if (!normalized) {
    throw new Error(SANDBOX_REQUIRED_MESSAGE);
  }
  if (isRiskyAllowedDirectory(normalized)) {
    throw new Error(SANDBOX_RISKY_ROOT_MESSAGE);
  }
  const canonical = canonicalizeScopePath(normalized);
  if (isBroadScopeRoot(canonical)) {
    throw new Error(SANDBOX_RISKY_ROOT_MESSAGE);
  }
  return canonical;
}

const TCC_PROTECTED_LIBRARY_SUBDIRS: readonly string[] = [
  "Mobile Documents",
  "CloudStorage",
  "Containers",
  "Group Containers",
  path.join("Application Support", "AddressBook"),
  "Calendars",
  path.join("Group Containers", "group.com.apple.reminders"),
];

const TCC_PROTECTED_VOLUMES_ROOT = "/Volumes";

const MAX_SYMLINK_HOPS = 32;

export function isTccProtectedPath(
  targetPath: string | null | undefined
): boolean {
  if (!targetPath) {
    return false;
  }
  const absolute = path.resolve(expandHomePath(targetPath));
  const libraryDir = path.join(os.homedir(), "Library");
  const roots = [
    ...tccProtectedDirectories(),
    ...TCC_PROTECTED_LIBRARY_SUBDIRS.map((name) => path.join(libraryDir, name)),
    TCC_PROTECTED_VOLUMES_ROOT,
  ];
  return (
    isUnderTccProtectedRoot(absolute, roots) ||
    isUnderTccProtectedRoot(
      resolveSymlinksWithoutReading(absolute, roots),
      roots
    )
  );
}

function isUnderTccProtectedRoot(
  absolute: string,
  roots: readonly string[]
): boolean {
  return (
    absolute
      .split(path.sep)
      .some((segment) => segment.toLowerCase().endsWith(".photoslibrary")) ||
    roots.some((root) => isPathAtOrUnder(absolute, root))
  );
}

function resolveSymlinksWithoutReading(
  absolute: string,
  roots: readonly string[]
): string {
  const pending = splitAbsolute(absolute);
  let resolved = path.parse(absolute).root;
  let hops = 0;
  while (pending.length > 0) {
    const next = path.join(resolved, pending.shift() ?? "");
    if (isUnderTccProtectedRoot(next, roots)) {
      return path.join(next, ...pending);
    }
    try {
      if (!fs.lstatSync(next).isSymbolicLink()) {
        resolved = next;
        continue;
      }
      hops += 1;
      if (hops > MAX_SYMLINK_HOPS) {
        return path.join(next, ...pending);
      }
      const target = path.resolve(resolved, fs.readlinkSync(next));
      pending.unshift(...splitAbsolute(target));
      resolved = path.parse(target).root;
    } catch {
      return path.join(next, ...pending);
    }
  }
  return resolved;
}

function splitAbsolute(absolute: string): string[] {
  return absolute
    .slice(path.parse(absolute).root.length)
    .split(path.sep)
    .filter(Boolean);
}
