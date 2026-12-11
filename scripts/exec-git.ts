import {
  type ExecFileSyncOptionsWithStringEncoding,
  execFileSync,
  type SpawnSyncOptionsWithStringEncoding,
  type SpawnSyncReturns,
  type StdioOptions,
  spawnSync,
} from "node:child_process";

export const GIT_MAX_BUFFER_BYTES = 64 * 1024 * 1024;

type StdioSlot = Extract<StdioOptions, readonly unknown[]>[number];

type GitStdio = "pipe" | [StdioSlot, "pipe", StdioSlot];

export type ExecGitOptions = Omit<
  ExecFileSyncOptionsWithStringEncoding,
  "encoding" | "stdio"
> & { stdio?: GitStdio };

export type SpawnGitOptions = Omit<
  SpawnSyncOptionsWithStringEncoding,
  "encoding" | "stdio"
> & { stdio?: GitStdio };

export function execGit(
  args: readonly string[],
  options: ExecGitOptions = {}
): string {
  return execFileSync("git", [...args], {
    maxBuffer: GIT_MAX_BUFFER_BYTES,
    ...options,
    encoding: "utf8",
  });
}

export function spawnGit(
  args: readonly string[],
  options: SpawnGitOptions = {}
): SpawnSyncReturns<string> {
  return spawnSync("git", [...args], {
    maxBuffer: GIT_MAX_BUFFER_BYTES,
    ...options,
    encoding: "utf8",
  });
}
