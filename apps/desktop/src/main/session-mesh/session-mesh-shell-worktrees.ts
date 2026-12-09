import path from "node:path";
import type { SessionMeshHookEvent } from "./session-mesh-hook-contract.js";
import { sessionMeshShellCommand } from "./session-mesh-tool-work.js";
import {
  isSessionMeshShellTool,
  type SessionMeshWorktreeBranch,
  sessionMeshShellWorktrees,
} from "./session-mesh-work-evidence.js";
import type { ResolvedSessionMeshWorkspace } from "./session-mesh-workspace.js";

const MAX_WORKTREES = 4;

export async function resolveSessionMeshWorktreeBranches(input: {
  event: SessionMeshHookEvent;
  cwd: string;
  repository: string;
  branch: string | undefined;
  resolve: (cwd: string) => Promise<ResolvedSessionMeshWorkspace>;
}): Promise<SessionMeshWorktreeBranch> {
  const { event, cwd, repository, branch, resolve } = input;
  const branches = new Map<string, string | undefined>([
    [path.resolve(cwd), branch],
  ]);
  const at = (directories: readonly string[]) =>
    path.resolve(cwd, ...directories);
  if (!isSessionMeshShellTool(event.data.tool_name)) {
    return (directories) => branches.get(at(directories));
  }
  const pending = [
    ...new Set(
      sessionMeshShellWorktrees(sessionMeshShellCommand(event)).map(at)
    ),
  ]
    .filter((directory) => !branches.has(directory))
    .slice(0, MAX_WORKTREES);
  await Promise.all(
    pending.map(async (directory) => {
      const resolved = await resolve(directory).catch(() => null);
      branches.set(
        directory,
        resolved?.repository === repository ? resolved.branch : undefined
      );
    })
  );
  return (directories) => branches.get(at(directories));
}
