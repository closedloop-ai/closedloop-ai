import {
  type BranchMetricLocContribution,
  BranchPublicationLocSource,
  branchPublicationChangeIdentity,
  branchPublicationLocIsWellFormed,
} from "./branch-publication-loc";

export function pushedLocContributions(
  contributions: readonly BranchMetricLocContribution[]
): BranchMetricLocContribution[] {
  return contributions.filter(
    (contribution) =>
      contribution.source === BranchPublicationLocSource.SuccessfulPush &&
      branchPublicationLocIsWellFormed(contribution)
  );
}

export function pushedChangeIdentities(
  contributions: readonly BranchMetricLocContribution[]
): Set<string> {
  return new Set(
    pushedLocContributions(contributions).map(branchPublicationChangeIdentity)
  );
}

export function pushedLocEvidenceIsComplete(
  contributions: readonly BranchMetricLocContribution[],
  affectsWindow: (contribution: BranchMetricLocContribution) => boolean
): boolean {
  const pushedIdentities = pushedChangeIdentities(contributions);
  return contributions
    .filter(affectsWindow)
    .every((contribution) =>
      pushedIdentities.has(branchPublicationChangeIdentity(contribution))
    );
}

export function hasPushedLocEvidence(
  contributions: readonly BranchMetricLocContribution[]
): boolean {
  return pushedLocContributions(contributions).length > 0;
}
