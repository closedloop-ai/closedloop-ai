"use client";

import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import type { SessionUntrackedRepositoryTarget } from "@repo/api/src/types/session-untracked-repository";
import { GitBranchIcon, GitPullRequestIcon } from "lucide-react";

export function SessionOtherRepositoriesValue({
  targets,
}: Readonly<{
  targets: readonly SessionUntrackedRepositoryTarget[];
}>) {
  return (
    <>
      {targets.map((target) => (
        <OtherRepositoryPill key={targetKey(target)} target={target} />
      ))}
    </>
  );
}

function OtherRepositoryPill({
  target,
}: Readonly<{ target: SessionUntrackedRepositoryTarget }>) {
  const Icon =
    target.kind === ArtifactRefTargetKind.PullRequest
      ? GitPullRequestIcon
      : GitBranchIcon;
  const content = (
    <>
      <Icon aria-hidden className="size-3.5" />
      <span className="mono">{target.repositoryFullName}</span>{" "}
      <span className="mono">{targetAddress(target)}</span>
    </>
  );
  if (target.url === undefined) {
    return <span className={PILL_CLASS_NAME}>{content}</span>;
  }
  return (
    <a
      className={PILL_CLASS_NAME}
      href={target.url}
      rel="noreferrer"
      target="_blank"
    >
      {content}
    </a>
  );
}

function targetAddress(target: SessionUntrackedRepositoryTarget): string {
  return target.kind === ArtifactRefTargetKind.PullRequest
    ? `#${target.prNumber}`
    : target.branchName;
}

function targetKey(target: SessionUntrackedRepositoryTarget): string {
  return `${target.kind}:${target.repositoryFullName}:${targetAddress(target)}`;
}

const PILL_CLASS_NAME = "sd3-result-pr sd3-other-repo-pill";
