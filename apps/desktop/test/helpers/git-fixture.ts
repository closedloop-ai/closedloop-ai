import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { hermeticGitEnv } from "../../scripts/hermetic-git-env.mjs";

const execFileAsync = promisify(execFile);

export const GIT_FIXTURE_CHILD_TIMEOUT_MS = 60_000;

export function runGitFixture(
  args: string[],
  cwd?: string
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync("git", args, {
    cwd,
    encoding: "utf8",
    env: hermeticGitEnv(),
    timeout: GIT_FIXTURE_CHILD_TIMEOUT_MS,
  });
}

export async function createRepoWithOrigin(
  root: string,
  name: string
): Promise<{ repoPath: string; originPath: string; fullName: string }> {
  const originPath = path.join(root, `${name}.git`);
  const repoPath = path.join(root, name);
  await runGitFixture(["init", "--bare", "-b", "main", originPath]);
  await runGitFixture(["clone", originPath, repoPath]);
  await runGitFixture(["config", "user.email", "test@example.com"], repoPath);
  await runGitFixture(["config", "user.name", "Test User"], repoPath);
  await fs.writeFile(path.join(repoPath, "README.md"), `# ${name}\n`);
  await runGitFixture(["add", "README.md"], repoPath);
  await runGitFixture(["commit", "-m", "initial"], repoPath);
  await runGitFixture(["push", "-u", "origin", "main"], repoPath);
  const fullName = `org/${name}`;
  await runGitFixture(
    ["remote", "set-url", "origin", `git@github.com:${fullName}.git`],
    repoPath
  );
  await runGitFixture(
    ["remote", "set-url", "--push", "origin", originPath],
    repoPath
  );
  return { repoPath, originPath, fullName };
}

export async function remoteBranchSha(
  originPath: string,
  branchName: string
): Promise<string> {
  const result = await runGitFixture([
    "--git-dir",
    originPath,
    "rev-parse",
    branchName,
  ]);
  return result.stdout.trim();
}
