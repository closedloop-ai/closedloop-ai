import { execFileSync, execSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { hermeticGitEnv } from "../scripts/hermetic-git-env.mjs";
import { GIT_FIXTURE_CHILD_TIMEOUT_MS } from "./helpers/git-fixture.js";

export const CODEX_UUID = "22222222-2222-4222-8222-222222222222";
export const LARGE_CACHE_READ_TOKENS = 2_192_635_647;

export function writeRollout(name: string, lines: unknown[]): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "codex-rollout-"));
  const filePath = path.join(dir, name);
  writeFileSync(
    filePath,
    `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
    "utf8"
  );
  return filePath;
}

export function writeTranscriptFile(lines: unknown[]): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "transcript-"));
  const filePath = path.join(dir, "transcript.jsonl");
  writeFileSync(
    filePath,
    `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`,
    "utf8"
  );
  return filePath;
}

export function emptyAttributionCache() {
  return {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  };
}

export function initGitRepoWithOrigin(dir: string, orgRepo: string): void {
  const options = {
    cwd: dir,
    stdio: "pipe",
    env: hermeticGitEnv(),
    timeout: GIT_FIXTURE_CHILD_TIMEOUT_MS,
  } as const;
  execSync("git init -q", options);
  execSync(`git remote add origin git@github.com:${orgRepo}.git`, options);
}

export function writeCountingGitShim(dir: string, name: string): string {
  const realGit = execFileSync("sh", ["-c", "command -v git"], {
    encoding: "utf8",
  }).trim();
  const shimPath = path.join(dir, name);
  const counterPath = `${shimPath}.count`;
  writeFileSync(counterPath, "", "utf8");
  writeFileSync(
    shimPath,
    `#!/bin/sh\nprintf 'x' >> '${counterPath}'\nexec '${realGit}' "$@"\n`,
    "utf8"
  );
  chmodSync(shimPath, 0o755);
  return shimPath;
}

export function readShimCount(shimPath: string): number {
  return readFileSync(`${shimPath}.count`, "utf8").length;
}
