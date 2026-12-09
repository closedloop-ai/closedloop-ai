import { createHash } from "node:crypto";

export const ArtifactKind = {
  Commit: "commit",
  Branch: "branch",
  PullRequest: "pull_request",
  ClosedloopArtifact: "closedloop_artifact",
  StorybookStory: "storybook_story",
} as const;
export type ArtifactKind = (typeof ArtifactKind)[keyof typeof ArtifactKind];

export type IdentityKeyInput = {
  kind: ArtifactKind;
  repoFullName?: string | null;
  gitDir?: string | null;
  sha?: string | null;
  branchName?: string | null;
  prNumber?: number | null;
  slug?: string | null;
  /** ISS-14805: a `storybook_story` artifact's build base. */
  deploymentUrl?: string | null;
};

export function identityScope(
  repoFullName?: string | null,
  gitDir?: string | null
): string {
  return repoFullName ?? gitDir ?? "";
}

export function computeIdentityKey(input: IdentityKeyInput): string {
  const scope = identityScope(input.repoFullName, input.gitDir);
  switch (input.kind) {
    case "commit":
      return `commit:${scope}:${input.sha ?? ""}`;
    case "branch":
      return `branch:${scope}:${input.branchName ?? ""}`;
    case "pull_request":
      return `pr:${scope}:${input.prNumber ?? ""}`;
    case "storybook_story":
      // ISS-14805: repo-agnostic, keyed on the full story reference.
      return `storybook:${JSON.stringify([
        input.slug ?? null,
        input.branchName ?? null,
        input.deploymentUrl ?? null,
      ])}`;
    default:
      return `cldoc:${input.slug ?? ""}`;
  }
}

export function artifactIdFromIdentityKey(identityKey: string): string {
  return createHash("md5").update(identityKey).digest("hex").slice(0, 16);
}
