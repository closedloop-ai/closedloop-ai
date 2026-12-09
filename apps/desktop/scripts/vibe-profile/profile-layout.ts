import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { HARNESS_HOME_ENV_KEYS } from "../../test/helpers/isolated-harness-homes";

export const VIBE_PROFILE_FILE = {
  Store: "agent-dashboard.sqlite",
  CorpusStore: "vibe-corpus-store.sqlite",
  AuthMaterial: "auth-material.json",
  SigningKey: "auth-signing-key.pem",
  Manifest: "vibe-profile.json",
  Settings: "desktop-settings.json",
  Session: "desktop-session.json",
  SigningKeys: "desktop-gateway-signing-keys.json",
} as const;

export const VIBE_HARNESS_HOMES_DIR = "harness-homes";

export type HarnessHomeKey = (typeof HARNESS_HOME_ENV_KEYS)[number];

export const DESKTOP_APP_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  ".."
);
export const REPO_ROOT = path.resolve(DESKTOP_APP_DIR, "..", "..");

export function vibeProfileHarnessHomes(
  profileDir: string
): Record<HarnessHomeKey, string> {
  const root = path.join(path.resolve(profileDir), VIBE_HARNESS_HOMES_DIR);
  return Object.fromEntries(
    HARNESS_HOME_ENV_KEYS.map((key) => [key, path.join(root, key)])
  ) as Record<HarnessHomeKey, string>;
}

export function vibeProfilePath(
  profileDir: string,
  file: (typeof VIBE_PROFILE_FILE)[keyof typeof VIBE_PROFILE_FILE]
): string {
  return path.join(path.resolve(profileDir), file);
}

export type ProfileDirPolicy = {
  readonly repoRoot: string;
  readonly isIgnored: (absolutePath: string) => boolean;
};

export function assertProfileDirAllowed(
  profileDir: string,
  policy: ProfileDirPolicy
): string {
  const absolute = path.resolve(profileDir);
  const relative = path.relative(path.resolve(policy.repoRoot), absolute);
  const insideRepo =
    relative === "" ||
    !(relative.startsWith("..") || path.isAbsolute(relative));
  if (!insideRepo) {
    return absolute;
  }
  if (relative === "") {
    throw new Error("refusing to use the repository root as a Desktop profile");
  }
  if (!policy.isIgnored(absolute)) {
    throw new Error(
      `refusing to write a Desktop profile inside the repository at ${relative}: git does not ignore it. Use a directory outside the repo or an ignored one such as .control/.`
    );
  }
  return absolute;
}

export const gitProfileDirPolicy: ProfileDirPolicy = {
  repoRoot: REPO_ROOT,
  isIgnored: (absolutePath) =>
    spawnSync("git", ["-C", REPO_ROOT, "check-ignore", "-q", absolutePath], {
      stdio: "ignore",
    }).status === 0,
};

export function mergeProfileSettings(
  profileDir: string,
  patch: Record<string, unknown>
): void {
  const settingsPath = vibeProfilePath(profileDir, VIBE_PROFILE_FILE.Settings);
  const existing = existsSync(settingsPath)
    ? z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(readFileSync(settingsPath, "utf8")))
    : {};
  writeFileSync(
    settingsPath,
    JSON.stringify({ ...existing, ...patch }, null, 2)
  );
}
