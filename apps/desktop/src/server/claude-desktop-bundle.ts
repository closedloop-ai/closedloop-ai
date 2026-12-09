import { readdirSync } from "node:fs";
import path from "node:path";

const CLAUDE_DESKTOP_SUPPORT_DIR = [
  "Library",
  "Application Support",
  "Claude",
  "claude-code",
] as const;

const CLAUDE_DESKTOP_BUNDLE_SUFFIX = [
  "claude.app",
  "Contents",
  "MacOS",
  "claude",
] as const;

const LEADING_VERSION_REGEX = /^\d+(?:\.\d+)*/;

export function claudeDesktopBundleRoot(
  platform: NodeJS.Platform,
  homeDir: string
): string | null {
  if (platform !== "darwin") {
    return null;
  }
  return path.join(homeDir, ...CLAUDE_DESKTOP_SUPPORT_DIR);
}

export function discoverBundledClaudeBinaries(root: string): string[] {
  let versionDirs: string[];
  try {
    versionDirs = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
  return versionDirs
    .sort(compareVersionDirsNewestFirst)
    .map((name) => path.join(root, name, ...CLAUDE_DESKTOP_BUNDLE_SUFFIX));
}

function versionSortKey(name: string): number[] {
  const match = LEADING_VERSION_REGEX.exec(name);
  if (match === null) {
    return [];
  }
  return match[0].split(".").map(Number);
}

function compareVersionDirsNewestFirst(a: string, b: string): number {
  const left = versionSortKey(a);
  const right = versionSortKey(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    const difference = (right[i] ?? -1) - (left[i] ?? -1);
    if (difference !== 0) {
      return difference;
    }
  }
  return b.localeCompare(a);
}
