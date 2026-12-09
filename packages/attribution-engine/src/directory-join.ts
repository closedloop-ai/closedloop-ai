import { sep } from "node:path";
import { ArtifactKind, stablePath } from "./evidence-terms.ts";
import type { Node } from "./graph-model.ts";
import { capturedDirectory } from "./pull-identity.ts";
import { type ShellSegment, shellSegments } from "./shell-segments.ts";
import type { TaskWrites } from "./task-writes.ts";
import { executableCommand } from "./tool-evidence.ts";
import { str } from "./transcript-fields.ts";
import { gitOperation } from "./worktree.ts";

export function directoryHandles(
  args: Record<string, unknown>,
  cwd: string | undefined,
  { chain, worktree }: { chain?: boolean; worktree?: boolean }
): Pick<Node, "chainDirectory" | "worktreeRoot"> {
  const command = executableCommand(args.command ?? args.cmd);
  if (!(command && (chain || worktree))) {
    return {};
  }
  const base = capturedDirectory(str(args.workdir ?? args.cwd) ?? cwd);
  const chainDirectoryValue = chain ? chainDirectory(command, base) : undefined;
  const worktreeRoot = worktree ? createdWorktree(command, base) : undefined;
  return {
    ...(chainDirectoryValue && { chainDirectory: chainDirectoryValue }),
    ...(worktreeRoot && { worktreeRoot }),
  };
}

export function chainDirectory(
  command: string,
  cwd?: string
): string | undefined {
  const segments = shellSegments(command, cwd);
  const leadingCd = segments[0]?.words[0] === "cd";
  const moved =
    segments.some(({ words }) => words[0] === "git" && words[1] === "-C") ||
    leadingCd;
  if (!moved || segments.some(unchained)) {
    return;
  }
  const directories = new Set(
    segments
      .filter(({ words }) => words[0] !== "cd")
      .map((segment) => workingDirectory(segment))
  );
  const [only, ...rest] = directories;
  return only && !rest.length ? withoutTrailingSeparator(only) : undefined;
}

export class DirectoryJoin {
  private readonly calls: readonly Node[];
  private readonly index: TaskWrites;

  constructor(calls: readonly Node[], index: TaskWrites) {
    this.calls = calls;
    this.index = index;
  }

  root(directory: string, close: number): string {
    if (this.index.forWorkspace(directory, close).length) {
      return directory;
    }
    return this.enclosing(directory, close) ?? directory;
  }

  covers(root: string, close: number): (cwd: string) => boolean {
    return (cwd) =>
      cwd === root ||
      (cwd.startsWith(root + sep) && !this.separated(root, cwd, close));
  }

  private enclosing(directory: string, close: number): string | undefined {
    const [nearest] = this.pushRoots(close)
      .filter((root) => directory.startsWith(root + sep))
      .sort((a, b) => b.length - a.length);
    return nearest && !this.separated(nearest, directory, close)
      ? nearest
      : undefined;
  }

  private pushRoots(close: number): string[] {
    return [
      ...new Set(
        this.index
          .ledgerWrites(close)
          .flatMap(({ push, artifact, cwd }) =>
            push &&
            artifact.kind === ArtifactKind.Branch &&
            artifact.repo &&
            cwd
              ? [cwd]
              : []
          )
      ),
    ];
  }

  private separated(root: string, directory: string, close: number): boolean {
    const between = (candidate: string) =>
      candidate.startsWith(root + sep) &&
      (directory === candidate || directory.startsWith(candidate + sep));
    const inner = directory
      .slice(root.length + 1)
      .split(sep)
      .slice(0, -1);
    return (
      inner.some((folder) => worktreeFolders.has(folder)) ||
      this.index
        .ledgerWrites(close)
        .some(({ cwd }) => cwd !== undefined && between(cwd)) ||
      this.calls.some(
        ({ worktreeRoot, line }) =>
          worktreeRoot !== undefined && line <= close && between(worktreeRoot)
      )
    );
  }
}

function unchained(
  { words }: ShellSegment,
  index: number,
  segments: readonly ShellSegment[]
): boolean {
  if (words[0] !== "cd") {
    return false;
  }
  const next = segments[index + 1];
  return (
    words.length !== 2 ||
    (next !== undefined && next.before !== "&&" && next.before !== ";")
  );
}

function createdWorktree(command: string, cwd?: string): string | undefined {
  for (const { words, cwd: directory } of shellSegments(command, cwd)) {
    const operation =
      words[0] === "git" ? gitOperation(words.join(" "), directory) : undefined;
    const path = operation?.worktreePath ?? operation?.detachedPath;
    if (path && words.includes("worktree")) {
      return withoutTrailingSeparator(path);
    }
  }
}

function workingDirectory({ words, cwd }: ShellSegment): string | undefined {
  if (words[0] === "git" && words[1] === "-C") {
    return stablePath(words[2] ?? "", cwd);
  }
  return cwd;
}

function withoutTrailingSeparator(directory: string): string {
  return directory.length > 1 && directory.endsWith(sep)
    ? directory.slice(0, -1)
    : directory;
}

const worktreeFolders = new Set(["worktrees", ".worktrees"]);
