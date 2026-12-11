import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { hermeticGitEnv } from "../scripts/hermetic-git-env.mjs";
import { GIT_FIXTURE_CHILD_TIMEOUT_MS } from "./helpers/git-fixture.js";

const execFileAsync = promisify(execFile);

export function saveEnvVars(
  keys: readonly string[]
): Record<string, string | undefined> {
  const saved: Record<string, string | undefined> = {};
  for (const key of keys) {
    saved[key] = process.env[key];
  }
  return saved;
}

export function restoreEnvVars(
  saved: Record<string, string | undefined>
): void {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

export async function initGitRepo(
  repoPath: string,
  options: { allowEmpty?: boolean } = {}
): Promise<void> {
  const commitStep = options.allowEmpty
    ? "git commit --allow-empty -m initial"
    : `echo "# initial" > README.md && git add . && git commit -m initial`;
  await execFileAsync(
    "/bin/sh",
    [
      "-c",
      [
        `git init -b main "${repoPath}"`,
        `cd "${repoPath}"`,
        "git config user.email test@test.com",
        "git config user.name Test",
        commitStep,
      ].join(" && "),
    ],
    { env: hermeticGitEnv(), timeout: GIT_FIXTURE_CHILD_TIMEOUT_MS }
  );
  try {
    execFileSync("git", ["rev-parse", "--git-dir"], {
      cwd: repoPath,
      stdio: "pipe",
      env: hermeticGitEnv(),
      timeout: GIT_FIXTURE_CHILD_TIMEOUT_MS,
    });
  } catch (err) {
    throw new Error(
      `initGitRepo(${repoPath}): git init appeared to succeed but no .git ` +
        "metadata was created. A fake git binary on PATH is the most likely cause. " +
        `${err instanceof Error ? err.message : String(err)}`
    );
  }
}
