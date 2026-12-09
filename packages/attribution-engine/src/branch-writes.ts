import {
  deletedLocalBranch,
  type GitPublication,
  localBranchDeletion,
  publicationCommand,
  publishedFromObject,
  verifiedPublication,
} from "./branch-publication.ts";
import { isPushLinked } from "./commit-push-links.ts";
import { EffectVerdict } from "./effects.ts";
import { type Artifact, ArtifactKind, stablePath } from "./evidence-terms.ts";
import { gitArguments, shellFailed, shellReadback } from "./git-command.ts";
import { commitReceipt } from "./git-effects.ts";
import type { Node } from "./graph-model.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import type { ResultRecord } from "./model.ts";
import type { PullIdentity } from "./pull-identity.ts";
import { namedBranchValue } from "./segment-prompts.ts";
import { shellDirectory, shellSegments } from "./shell-segments.ts";

export function literalCommitCommand(command: string, cwd?: string): boolean {
  if (!mentionsGit.test(command)) {
    return false;
  }
  const segments = shellSegments(command, cwd);
  const last = segments.at(-1);
  return Boolean(
    last &&
      gitVerb(last.words) === "commit" &&
      !last.words.some((word) => dryRun.test(word)) &&
      segments
        .slice(0, -1)
        .every(({ words }) => words[0] === "cd" || gitVerb(words) === "add") &&
      segments.slice(1).every(({ before }) => before === "&&")
  );
}

export function literalCommitDirectory(
  command: string,
  cwd?: string
): string | undefined {
  if (!literalCommitCommand(command, cwd)) {
    return;
  }
  const last = shellSegments(command, cwd).at(-1);
  const directory =
    last && gitArguments(last.words, receiptFeatures.gitConfigCommit).directory;
  if (directory !== undefined) {
    return stablePath(directory, last?.cwd);
  }
  return last?.cwd;
}

export function settledBranchCommit(
  node: Node,
  result: ResultRecord
): Artifact | undefined {
  if (
    (!(node.cwd || node.branch) && node.scope?.kind !== ArtifactKind.Issue) ||
    node.failed ||
    node.effectVerdict === EffectVerdict.Conflict ||
    shellFailed(result)
  ) {
    return;
  }
  const id = namedBranchValue(commitReceipt(result)?.branch);
  if (id && (!node.branch || node.branch.id === id)) {
    return node.branch ?? { kind: ArtifactKind.Branch, id };
  }
}

export function paidBranchCommit(node: Node): Artifact | undefined {
  return !receiptFeatures.commitNeedsPush || isPushLinked(node)
    ? node.branchCommit
    : undefined;
}

export function settledBranchWrite(node: Node): Artifact | undefined {
  const commit = paidBranchCommit(node);
  if (commit) {
    return commit;
  }
  if (node.branchPublication) {
    return (
      node.branch ?? { kind: ArtifactKind.Branch, id: node.branchPublication }
    );
  }
}

function gitVerb(words: readonly string[]): string | undefined {
  if (words[0] === "git") {
    return words[gitArguments(words, receiptFeatures.gitConfigCommit).start];
  }
}

const mentionsGit = /\bgit\s/;
const dryRun = /^--(?:dry-run|no-op)(?:=|$)|^-n$/;

type BranchWriteIntent = {
  publication?: GitPublication;
  deletesLocalBranch?: string;
  verifiesCommit?: string;
  stagedPaths?: string[];
};

export function branchWriteIntent(
  tool: string,
  command: string,
  cwd?: string
): BranchWriteIntent | undefined {
  if (gitShellTool.test(tool)) {
    const publication = publicationCommand(command, cwd);
    const deletesLocalBranch = localBranchDeletion(command, cwd);
    const verifiesCommit = checkedObject(command, cwd);
    const stagedPaths = stagedCommitPaths(command, cwd);
    if (publication || deletesLocalBranch || verifiesCommit || stagedPaths) {
      return { publication, deletesLocalBranch, verifiesCommit, stagedPaths };
    }
  }
}

export function observeBranchWrite(
  node: Node,
  intent: BranchWriteIntent | undefined,
  result: ResultRecord,
  identity: PullIdentity
): void {
  if (intent?.publication) {
    const origin = identity.repositoryAt(intent.publication.cwd);
    const artifact = verifiedPublication(intent.publication, result, origin, {
      current: node.branch?.id,
      foreignOrigin: identity.foreignOrigin(intent.publication.cwd),
    });
    if (artifact) {
      node.branch = artifact;
      node.branchPublication = artifact.id;
      if (publishedFromObject(intent.publication, result)) {
        node.publishedObject = true;
      }
      node.cwd = intent.publication.cwd ?? node.cwd;
    }
  }
  if (intent?.stagedPaths && !result.failed && !shellFailed(result)) {
    node.stagedPaths = intent.stagedPaths;
  }
  if (intent?.verifiesCommit) {
    node.checkedCommit = verifiedObject(
      intent.verifiesCommit,
      result,
      identity.repositoryAt(node.cwd)
    );
  }
  const deleted =
    intent?.deletesLocalBranch &&
    deletedLocalBranch(intent.deletesLocalBranch, result);
  if (deleted) {
    const repo = identity.repositoryAt(node.cwd);
    node.effect = {
      kind: ArtifactKind.Branch,
      id: deleted,
      ...(repo && { repo }),
    };
    node.effectVerdict = EffectVerdict.Verified;
  }
}

function stagedCommitPaths(
  command: string,
  cwd?: string
): string[] | undefined {
  if (!(command.includes("git add ") && command.includes("git commit "))) {
    return;
  }
  const segments = shellSegments(command, cwd);
  const commit = segments.findIndex(
    ({ words, before }) =>
      before === "&&" &&
      gitVerb(words) === "commit" &&
      !words.some((word) => dryRun.test(word))
  );
  if (commit < 1) {
    return;
  }
  const previous = segments.slice(0, commit);
  if (
    !previous.slice(1).every(({ before }) => before === "&&") ||
    previous.some(
      ({ words }) =>
        words[0] !== "cd" && !beforeCommit.has(gitVerb(words) ?? "")
    )
  ) {
    return;
  }
  const worktree = segments[commit]?.cwd;
  const paths = previous.flatMap(({ words, cwd: directory }) =>
    words[0] === "git" && words[1] === "add" && directory === worktree
      ? words.slice(2).flatMap((word) => {
          const path = stagedFile.test(word) && shellDirectory(word, directory);
          return path ? [path] : [];
        })
      : []
  );
  return paths.length ? [...new Set(paths)] : undefined;
}

const beforeCommit = new Set(["add", "status", "diff"]);
const stagedFile = /^(?:\.?\/)?[\w.-]+(?:\/[\w.-]+)*\.[a-z\d]+$/i;

function checkedObject(command: string, cwd?: string): string | undefined {
  const [segment, extra] = shellSegments(command, cwd);
  const words = segment?.words;
  if (extra || segment?.before || !words || words.length !== 4) {
    return;
  }
  if (
    words[0] === "git" &&
    words[1] === "rev-parse" &&
    words[2] === "--verify"
  ) {
    return checkObjectTarget.exec(words[3] ?? "")?.[1]?.toLowerCase();
  }
}

function verifiedObject(
  expected: string,
  result: ResultRecord,
  repo?: string
): Artifact | undefined {
  const { visible, stored } = shellReadback(result);
  const received = (visible || stored)?.toLowerCase();
  if (
    !(result.failed || shellFailed(result)) &&
    received &&
    fullSha.test(received) &&
    received.startsWith(expected) &&
    (!(visible && stored) || visible.toLowerCase() === stored.toLowerCase())
  ) {
    return { kind: ArtifactKind.Commit, id: received, ...(repo && { repo }) };
  }
}

const checkObjectTarget = /^([a-f0-9]{7,64})\^\{commit\}$/i;
const fullSha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const gitShellTool = /^(?:bash|exec_command|shell_command|local_shell_call)$/i;
