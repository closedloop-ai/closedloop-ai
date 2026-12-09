import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export const FORBIDDEN_TOKEN_NEEDLES = [
  ["CL", "POSTHOG"].join("_"),
  ["posthog", "node"].join("-"),
  ["posthog", "config"].join("-"),
  ["PostHog", "Analytics"].join(""),
  ["phc", "_"].join(""),
];

export const DESKTOP_SOURCE_SCAN_ROOTS = [
  "apps/desktop/electron-builder.yml",
  "apps/desktop/package.json",
  "apps/desktop/src",
] as const;

export const GITHUB_SCAN_ROOTS = [".github"] as const;

const BINARY_PATH_PATTERN = /\.(icns|png|zip|dmg)$/i;

const SKIPPED_DIRECTORY_ENTRIES = new Set(["dist", "dist-dmg", "node_modules"]);

export function collectTokenSurfaceMatches(
  absolutePath: string,
  relativePath: string,
  matches: string[]
): void {
  if (statSync(absolutePath).isDirectory()) {
    for (const entry of readdirSync(absolutePath)) {
      if (SKIPPED_DIRECTORY_ENTRIES.has(entry)) {
        continue;
      }
      collectTokenSurfaceMatches(
        path.join(absolutePath, entry),
        path.join(relativePath, entry),
        matches
      );
    }
    return;
  }

  if (BINARY_PATH_PATTERN.test(relativePath)) {
    return;
  }

  const contents = readFileSync(absolutePath, "utf8");
  for (const needle of FORBIDDEN_TOKEN_NEEDLES) {
    if (contents.includes(needle)) {
      matches.push(`${relativePath}: ${needle}`);
    }
  }
}
