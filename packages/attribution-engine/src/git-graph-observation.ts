import {
  hostedPublicationReceipt,
  publicationRepository,
} from "./branch-publication.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import type { Node } from "./graph-model.ts";
import type { ResultRecord } from "./model.ts";
import type { PullIdentity } from "./pull-identity.ts";
import type { GitOperation, Worktrees } from "./worktree.ts";

export function applyGitObservation(
  node: Node,
  git: GitOperation,
  result: ResultRecord,
  {
    worktrees,
    pullIdentity,
    editors,
  }: {
    worktrees: Worktrees;
    pullIdentity: PullIdentity;
    editors: Map<string, Set<Node>>;
  }
): void {
  if (
    recordCreation(node, git) &&
    !(git.switchesBranch || git.createsWorktree)
  ) {
    return;
  }
  worktrees.apply(git, result);
  const directory = git.workdir ?? node.cwd;
  const checkedOut = worktrees.branch(
    directory,
    pullIdentity.repositoryAt(directory)
  );
  const receipt = hostedPublicationReceipt(git.pushesBranch, result, node);
  const observedRepo = receipt ? publicationRepository(result) : undefined;
  const repo =
    observedRepo ??
    (git.pushRemote === "origin"
      ? pullIdentity.repositoryAt(directory)
      : undefined);
  node.branchPublication = observedRepo === null ? undefined : receipt;
  const target = git.pushesBranch
    ? {
        id: git.pushesBranch,
        kind: ArtifactKind.Branch,
        ...(repo && { repo }),
      }
    : undefined;
  node.branch = target ?? checkedOut;
  if (
    target &&
    git.workdir &&
    (git.pushesSource === "HEAD" || git.pushesSource === checkedOut?.id)
  ) {
    for (const edit of editors.get(git.workdir) ?? []) {
      edit.branch ??= target;
    }
    editors.delete(git.workdir);
  }
}

function recordCreation(node: Node, git: GitOperation): boolean {
  const worktree =
    git.createsWorktree && git.worktreePath
      ? { path: git.worktreePath, branch: git.createsWorktree }
      : undefined;
  if (!(git.createsBranch || worktree)) {
    return false;
  }
  node.recordedGitCreation = { branch: git.createsBranch, worktree };
  return true;
}
