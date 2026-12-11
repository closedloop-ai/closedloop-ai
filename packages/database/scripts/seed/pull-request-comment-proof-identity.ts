import { deterministicUuid } from "./helpers";

export const PullRequestCommentProofFixture = {
  Complete: "complete",
  MissingLane: "missing-lane",
} as const;
export type PullRequestCommentProofFixture =
  (typeof PullRequestCommentProofFixture)[keyof typeof PullRequestCommentProofFixture];

export function pullRequestCommentProofIdentity(
  organizationId: string,
  fixture: PullRequestCommentProofFixture
) {
  const orgPrefix = organizationId.slice(0, 8);
  return {
    branchArtifactId: deterministicUuid(
      `artifact:branch:${organizationId}:pr-comment-proof-${fixture}`
    ),
    branchSlug: `seed-pr-comment-proof-${fixture}-${orgPrefix}`,
    sessionArtifactId: deterministicUuid(
      `artifact:session:${organizationId}:pr-comment-proof-${fixture}`
    ),
    sessionSlug: `seed-pr-comment-proof-session-${fixture}-${orgPrefix}`,
  };
}

export function pullRequestCommentProofArtifactId(
  slug: string,
  organizationId: string
): string | undefined {
  for (const fixture of Object.values(PullRequestCommentProofFixture)) {
    const identity = pullRequestCommentProofIdentity(organizationId, fixture);
    if (slug === identity.branchSlug) {
      return identity.branchArtifactId;
    }
    if (slug === identity.sessionSlug) {
      return identity.sessionArtifactId;
    }
  }
  return;
}
