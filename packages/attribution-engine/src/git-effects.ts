import { EffectVerdict } from "./effects.ts";
import { ArtifactKind, stablePath } from "./evidence-terms.ts";
import {
  gitArguments,
  literalGit,
  shellBody,
  shellFailed,
  shellReadback,
} from "./git-command.ts";
import type { Node } from "./graph-model.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import type { CallRecord, ResultRecord } from "./model.ts";
import { shellSegments } from "./shell-segments.ts";
import { object, str } from "./transcript-fields.ts";

const GitProbeKind = {
  Commit: "commit",
  Head: "head",
  Quiet: "quiet",
} as const;
type GitProbeKind = (typeof GitProbeKind)[keyof typeof GitProbeKind];
export type GitProbe = { directory: string; operation: GitProbeKind };
type Commit = { branch: string; sha: string };
type History = {
  directory: string;
  before: string;
  attachedBranch?: string;
  commit?: Commit & { node: Node };
};

export class GitEffects {
  private history: History | undefined;
  private readonly open = new Set<number>();
  private overlap = false;
  private readonly legacy: boolean;

  constructor(legacy: boolean) {
    this.legacy = legacy;
  }

  begin(call: CallRecord, node: Node): GitProbe | undefined {
    if (!shellTool.test(call.name)) {
      return;
    }
    this.overlap ||= this.open.size > 0;
    this.open.add(node.index);
    const command = str(call.args.command ?? call.args.cmd);
    const directory = str(call.args.workdir) ?? call.cwd;
    const probe = command
      ? gitProbe(command, directory, this.legacy)
      : undefined;
    if (this.overlap || !probe || probe.directory !== this.history?.directory) {
      this.history = undefined;
    }
    return probe;
  }

  finish(node: Node, result: ResultRecord, probe: GitProbe | undefined): void {
    if (!this.open.delete(node.index)) {
      return;
    }
    const overlapping = this.overlap;
    this.overlap = overlapping && this.open.size > 0;
    if (overlapping || !probe || node.failed || shellFailed(result)) {
      this.history = undefined;
      return;
    }
    if (probe.operation === GitProbeKind.Head) {
      this.recordHead(probe.directory, shellOutput(result), node.branch?.id);
    } else if (probe.operation === GitProbeKind.Quiet) {
      this.recordQuietCommit(node, result);
    } else {
      this.recordCommit(node, result);
    }
  }

  clear(): void {
    this.history = undefined;
    this.open.clear();
    this.overlap = false;
  }

  private recordHead(
    directory: string,
    value: string,
    attachedBranch?: string
  ): void {
    const previous = this.history;
    const head = verifiedHead.test(value) ? value.toLowerCase() : undefined;
    this.history = head
      ? { directory, before: head, attachedBranch }
      : undefined;
    const commit = previous?.commit;
    if (
      commit &&
      head &&
      previous &&
      !previous.before.startsWith(commit.sha) &&
      head.startsWith(commit.sha)
    ) {
      const repo = commit.node.branch?.repo;
      if (!receiptFeatures.commitNeedsPush) {
        commit.node.effect = {
          kind: ArtifactKind.Branch,
          id: commit.branch,
          ...(repo && { repo }),
        };
      }
      commit.node.commitEvidence = {
        kind: ArtifactKind.Commit,
        id: head,
        ...(repo && { repo }),
      };
      commit.node.effectVerdict = EffectVerdict.Verified;
    }
  }

  private recordQuietCommit(node: Node, result: ResultRecord): void {
    const previous = this.history;
    this.history = undefined;
    const branch = node.branch;
    const head = shellOutput(result).toLowerCase();
    if (
      branch &&
      previous?.attachedBranch === branch.id &&
      verifiedHead.test(head) &&
      head !== previous.before
    ) {
      if (!receiptFeatures.commitNeedsPush) {
        node.effect = branch;
      }
      node.commitEvidence = {
        kind: ArtifactKind.Commit,
        id: head,
        ...(branch.repo && { repo: branch.repo }),
      };
      node.effectVerdict = EffectVerdict.Verified;
    }
  }

  private recordCommit(node: Node, result: ResultRecord): void {
    const current = this.history;
    this.history = undefined;
    if (!current || current.commit) {
      return;
    }
    const receipt = commitReceipt(result);
    if (receipt === null) {
      node.effectVerdict = EffectVerdict.Conflict;
    } else if (receipt) {
      this.history = { ...current, commit: { ...receipt, node } };
    }
  }
}

function gitProbe(
  command: string,
  cwd: string | undefined,
  legacy: boolean
): GitProbe | undefined {
  const quiet = quietCommitDirectory(command, cwd);
  if (quiet) {
    return { directory: quiet, operation: GitProbeKind.Quiet };
  }
  const invocation = literalGit(command, cwd);
  if (!invocation?.directory) {
    return;
  }
  const {
    directory,
    args: [commandName, ...argumentsForGit],
  } = invocation;
  if (commandName === "rev-parse" && headArgs.has(argumentsForGit.join(" "))) {
    return { directory, operation: GitProbeKind.Head };
  }
  if (
    legacy &&
    commandName === "commit" &&
    !argumentsForGit.some((arg) => dryRun.test(arg))
  ) {
    return { directory, operation: GitProbeKind.Commit };
  }
}

export function quietCommitDirectory(
  command: string,
  cwd?: string
): string | undefined {
  if (!quietCandidate.test(command)) {
    return;
  }
  const segments = shellSegments(command, cwd);
  if (!segments.slice(1).every(({ before }) => before === "&&")) {
    return;
  }
  const active = segments.filter(({ words }) => words[0] !== "cd");
  const commands = active.map(({ words, cwd: directory }) => {
    if (words[0] !== "git") {
      return undefined;
    }
    const git = gitArguments(words, receiptFeatures.gitConfigCommit);
    return {
      argv: words.slice(git.start),
      cwd:
        git.directory === undefined
          ? directory
          : stablePath(git.directory, directory),
    };
  });
  const head = commands.at(-1);
  const commit = commands.at(-2);
  if (
    head?.cwd &&
    head.argv[0] === "rev-parse" &&
    headArgs.has(head.argv.slice(1).join(" ")) &&
    commit?.argv[0] === "commit" &&
    commit.argv.some((arg) => quietOption.test(arg)) &&
    !commit.argv.some((arg) => dryRun.test(arg)) &&
    commands.every((git) => git?.cwd === head.cwd) &&
    commands.slice(0, -2).every((git) => git?.argv[0] === "add")
  ) {
    return head.cwd;
  }
}

const quietCandidate = /\bgit\b[^;\r\n|]{0,160}\bcommit\b/;
const quietOption = /^(?:--quiet|-[a-zA-Z]*q[a-zA-Z]*)$/;

export function commitReceipt(result: ResultRecord): Commit | null | undefined {
  const visible = printedCommit(shellBody(result.text));
  const stored = printedCommit(str(result.data.stdout) ?? "");
  if (visible === null || stored === null) {
    return null;
  }
  if (
    visible &&
    stored &&
    (visible.branch !== stored.branch || visible.sha !== stored.sha)
  ) {
    return null;
  }
  const parsed = visible ?? stored;
  const metadata = object(object(result.data.gitOperation).commit);
  if (
    parsed &&
    Object.keys(metadata).length &&
    (str(metadata.branch) !== parsed.branch ||
      str(metadata.sha)?.toLowerCase() !== parsed.sha)
  ) {
    return null;
  }
  return parsed;
}

export function printedCommit(text: string): Commit | null | undefined {
  const matches = text.matchAll(commitLine);
  const first = matches.next().value?.groups;
  if (!matches.next().done) {
    return null;
  }
  const branch = first?.branch;
  const sha = first?.sha;
  if (branch && sha) {
    return { branch, sha: sha.toLowerCase() };
  }
}

function shellOutput(result: ResultRecord): string {
  const { visible, stored } = shellReadback(result);
  if (
    verifiedHead.test(visible) &&
    (!stored || stored.toLowerCase() === visible.toLowerCase())
  ) {
    return visible;
  }
  return visible ? "" : (stored ?? "");
}

const shellTool =
  /^(?:Bash|exec|exec_command|shell_command|local_shell_call|write_stdin)$/i;
const headArgs = new Set(["HEAD", "--verify HEAD"]);
const dryRun = /^--(?:dry-run|no-op)(?:=|$)/;
const verifiedHead = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const commitLine =
  /^\[(?<branch>[\w./-]+)(?: \(root-commit\))? (?<sha>[a-f0-9]{7,64})\](?:[ \t]|$)/gim;
