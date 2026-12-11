import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { getResolvedGitPathAsync } from "./binary-path-overrides.js";

function execFileText(
  file: string,
  args: string[],
  options: { cwd: string; timeout: number }
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        cwd: options.cwd,
        encoding: "utf8",
        timeout: options.timeout,
      },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(stdout.toString());
      }
    );
  });
}

const ORIGIN_REMOTE_FULL_NAME_PATTERN = /[:/]([^/:]+\/[^/]+?)(?:\.git)?$/;

export const RepoFullNameStatus = {
  Resolved: "resolved",
  NoOrigin: "no_origin",
  SpawnFailed: "spawn_failed",
} as const;
export type RepoFullNameStatus =
  (typeof RepoFullNameStatus)[keyof typeof RepoFullNameStatus];

export type RepoFullNameOutcome =
  | { status: typeof RepoFullNameStatus.Resolved; repoFullName: string }
  | { status: typeof RepoFullNameStatus.NoOrigin; repoFullName: null }
  | { status: typeof RepoFullNameStatus.SpawnFailed; repoFullName: null };

export async function resolveRepoFullNameOutcomeAsync(
  repoPath: string
): Promise<RepoFullNameOutcome> {
  if (!(await pathExists(repoPath))) {
    return { status: RepoFullNameStatus.NoOrigin, repoFullName: null };
  }
  const gitPath = await getResolvedGitPathAsync();
  let stdout: string;
  try {
    stdout = await execFileText(gitPath, ["remote", "get-url", "origin"], {
      cwd: repoPath,
      timeout: 10_000,
    });
  } catch (error) {
    return classifyExecFileFailure(error);
  }
  const sshMatch = ORIGIN_REMOTE_FULL_NAME_PATTERN.exec(stdout.trim());
  if (sshMatch) {
    return {
      status: RepoFullNameStatus.Resolved,
      repoFullName: sshMatch[1],
    };
  }
  return { status: RepoFullNameStatus.NoOrigin, repoFullName: null };
}

function classifyExecFileFailure(error: unknown): RepoFullNameOutcome {
  const failed = {
    status: RepoFullNameStatus.SpawnFailed,
    repoFullName: null,
  } as const;
  if (typeof error !== "object" || error === null) {
    return failed;
  }
  if ("killed" in error && error.killed === true) {
    return failed;
  }
  if (
    "signal" in error &&
    error.signal !== null &&
    error.signal !== undefined
  ) {
    return failed;
  }
  if ("code" in error && typeof error.code === "number") {
    return { status: RepoFullNameStatus.NoOrigin, repoFullName: null };
  }
  return failed;
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}
