import { sep } from "node:path";
import {
  type Artifact,
  ArtifactKind,
  stablePath,
  unquote,
} from "./evidence-terms.ts";
import {
  confirmedCheckoutBranch,
  literalGit,
  shellFailed,
  shellReadback,
} from "./git-command.ts";
import type { ResultRecord } from "./model.ts";
import { withoutCompressor } from "./output-compressor.ts";
import { Detector } from "./rules/detectors.ts";

export type GitOperation = {
  checkoutObject?: { standalone: boolean };
  createsWorktree?: string;
  createsBranch?: string;
  detachedPath?: string;
  removesWorktree?: string;
  switchesBranch?: string;
  pushRemote?: string;
  pushesBranch?: string;
  pushesSource?: string;
  readsBranch?: boolean;
  repo?: string;
  workdir?: string;
  worktreePath?: string;
};

export function gitOperation(
  command: string,
  cwd?: string
): GitOperation | undefined {
  if (command.includes("--show-current") || command.includes("symbolic-ref")) {
    const observation = literalGit(command, cwd);
    if (observation?.directory && branchReads.has(observation.args.join(" "))) {
      return { readsBranch: true, workdir: observation.directory };
    }
  }
  const match = gitCommand.exec(withoutCompressor(command));
  if (!match?.groups || pretend.test(command)) {
    return;
  }
  const at = match.groups.path ? stablePath(match.groups.path, cwd) : cwd;
  const args = argsOf(match.groups.args ?? "");
  switch (args[0]) {
    case "worktree":
      return args[1] === "remove"
        ? worktreeRemoval(args, at)
        : worktreeAdd(args, at);
    case "branch": {
      const [, branch, start] = args;
      return branch &&
        branchName.test(branch) &&
        (!start || branchName.test(start)) &&
        args.length <= 3
        ? { createsBranch: branch, workdir: at }
        : undefined;
    }
    case "switch":
    case "checkout":
      if (detaches(args)) {
        return { detachedPath: at, workdir: at };
      }
      return checkoutBranch(args, at, command, cwd);
    case "push":
      return { ...pushedRef(args), workdir: at };
    default:
      return;
  }
}

export class Worktrees {
  private readonly branches = new Map<string, string | null>();
  private readonly detectors: readonly Detector[];

  constructor(detectors: readonly Detector[]) {
    this.detectors = detectors;
  }

  apply(op: GitOperation, result: ResultRecord): void {
    if (
      op.readsBranch &&
      op.workdir &&
      this.detectors.includes(Detector.GitBranchReadback) &&
      !shellFailed(result)
    ) {
      const { visible, stored } = shellReadback(result);
      const branch = visible || stored;
      if (
        (!(visible && stored) || visible === stored) &&
        branch &&
        branchName.test(branch)
      ) {
        this.branches.set(op.workdir, branch);
      }
    }
    if (op.removesWorktree && !shellFailed(result)) {
      this.branches.set(op.removesWorktree, null);
    }
    if (op.detachedPath) {
      this.branches.set(op.detachedPath, null);
    }
    if (op.createsWorktree && op.worktreePath) {
      this.branches.set(op.worktreePath, op.createsWorktree);
    }
    const branch = op.switchesBranch;
    if (branch && op.workdir) {
      const object = op.checkoutObject;
      const attached =
        !object ||
        (object.standalone && confirmedCheckoutBranch(result, branch));
      this.branches.set(op.workdir, attached ? branch : null);
    }
  }

  branch(cwd: string | undefined, repo?: string): Artifact | undefined {
    if (!cwd) {
      return;
    }
    let name: string | undefined;
    let longest = -1;
    for (const [path, branch] of this.branches) {
      if (
        path.length > longest &&
        (cwd === path || cwd.startsWith(path + sep))
      ) {
        name = branch ?? undefined;
        longest = path.length;
      }
    }
    return name
      ? { id: name, kind: ArtifactKind.Branch, ...(repo && { repo }) }
      : undefined;
  }
}

function checkoutBranch(
  args: readonly string[],
  workdir: string | undefined,
  command: string,
  cwd: string | undefined
): GitOperation | undefined {
  const positional = args.slice(1).filter((arg) => !arg.startsWith("-"));
  const branch = positional.find((arg) => branchName.test(arg));
  if (!branch || args.includes("--")) {
    return;
  }
  const object =
    args[0] === "checkout" &&
    objectId.test(branch) &&
    !args.some((arg) => branchOptions.has(arg));
  if (object && positional.length > 1) {
    return;
  }
  return {
    switchesBranch: branch,
    createsBranch: args.some((arg) => creationOptions.has(arg))
      ? branch
      : undefined,
    workdir,
    checkoutObject: object
      ? { standalone: Boolean(literalGit(command, cwd)) }
      : undefined,
  };
}

function worktreeAdd(
  args: readonly string[],
  cwd?: string
): GitOperation | undefined {
  if (args[1] !== "add") {
    return;
  }
  const tail = args.slice(2);
  const branchAt = tail.findIndex((arg) => arg === "-b" || arg === "-B");
  const free = tail.filter(
    (arg, index) =>
      !(arg.startsWith("-") || (branchAt >= 0 && index === branchAt + 1))
  );
  const path = free[0];
  const branch = branchAt >= 0 ? tail[branchAt + 1] : free[1];
  if (path && detaches(tail)) {
    return { detachedPath: stablePath(path, cwd) };
  }
  if (path && branch && branchName.test(branch)) {
    return {
      createsWorktree: branch,
      createsBranch: branchAt >= 0 ? branch : undefined,
      worktreePath: stablePath(path, cwd),
    };
  }
}

function worktreeRemoval(
  args: readonly string[],
  cwd?: string
): GitOperation | undefined {
  const positional = args
    .slice(2)
    .filter((arg) => arg !== "-f" && arg !== "--force");
  const path = positional[0];
  if (positional.length === 1 && path && !path.startsWith("-")) {
    return { removesWorktree: stablePath(path, cwd) };
  }
}

function detaches(args: readonly string[]): boolean {
  return args.includes("--detach") || args.includes("-d");
}

function pushedRef(
  args: readonly string[]
): Pick<GitOperation, "pushesBranch" | "pushesSource" | "pushRemote"> {
  const [remote, refspec] = args.slice(1).filter((arg) => !arg.startsWith("-"));
  const [rawSource, rawTarget] = refspec?.split(":") ?? [];
  const source = rawSource?.replace(refsHeads, "");
  const target = (rawTarget ?? rawSource)?.replace(refsHeads, "");
  if (
    source &&
    target &&
    branchName.test(source) &&
    branchName.test(target) &&
    target !== "HEAD"
  ) {
    return { pushesBranch: target, pushesSource: source, pushRemote: remote };
  }
  return {};
}

function argsOf(value: string): string[] {
  return [...value.matchAll(shellWord)].map(([word]) => unquote(word));
}

const gitCommand =
  /(?:^|[\n;&]\s*)\s*git(?:\s+-C\s+(?<path>[^ \t]+))?\s+(?<args>[^\n;&|]+)/;
const branchName = /^(?!-)[\w./-]+$/;
const objectId = /^[\da-f]{4,64}$/i;
const creationOptions = new Set(["-b", "-B", "-c", "-C", "--orphan"]);
const branchOptions = new Set(["-b", "-B", "--orphan", "--track", "-t"]);
const branchReads = new Set([
  "branch --show-current",
  "symbolic-ref --short HEAD",
]);
const shellWord = /"[^"]*"|'[^']*'|[^\s]+/g;
const pretend = /(?:^|\s)--(?:dry-run|no-op)(?:\s|$)/;
const refsHeads = /^refs\/heads\//;
