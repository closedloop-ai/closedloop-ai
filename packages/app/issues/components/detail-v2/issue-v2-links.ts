import {
  type ArtifactLinkBranchMeasurements,
  type ArtifactLinkEndpoint,
  type ArtifactLinkMeasuredPullRequest,
  type ArtifactLinkWithEndpoints,
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import type { ChecksStatus } from "@repo/api/src/types/branch-checks";
import { normalizeRepoFullName } from "@repo/api/src/types/branch-repository";
import type { BranchChecksRollup } from "@repo/app/branches/components/branch-checks-status-value";
import { pullRequestLifecycleLabel } from "@repo/app/github/lib/pull-request-lifecycle";
import type {
  LinkedArtifactTableGroup,
  LinkedArtifactTableRow,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-linked-artifacts-table";
import {
  LINKED_ARTIFACT_ISSUES_GROUP,
  linkedArtifactGroups,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/linked-artifact-groups";
import type { IssueParent } from "../issue-card/issue-parent-line";
import type { LinkedWorkBranch } from "../linked-work/linked-work-card";

export type IssueLinkHosts = Readonly<{
  documentHref: (slug: string) => string | null;
  branchHref: (endpoint: ArtifactLinkEndpoint) => string | null;
}>;

function issueLinkedArtifactGroups(
  hosts: IssueLinkHosts,
  links: readonly ArtifactLinkWithEndpoints[],
  pageArtifactId: string
): LinkedArtifactTableGroup[] {
  return linkedArtifactGroups({
    hrefFor: (endpoint) => endpointHref(hosts, endpoint),
    links,
    pageArtifactId,
    pullRequestStatus: pullRequestLifecycleLabel,
  });
}

export function issueSubIssueRows(
  hosts: IssueLinkHosts,
  links: readonly ArtifactLinkWithEndpoints[],
  pageArtifactId: string
): readonly LinkedArtifactTableRow[] {
  const subIssueLinks = links.filter(
    (link) =>
      link.linkType === LinkType.Produces &&
      link.sourceId === pageArtifactId &&
      isIssue(link.target)
  );
  return (
    issueLinkedArtifactGroups(hosts, subIssueLinks, pageArtifactId).find(
      (group) => group.key === LINKED_ARTIFACT_ISSUES_GROUP.key
    )?.rows ?? []
  );
}

export function issueParent(
  hosts: IssueLinkHosts,
  links: readonly ArtifactLinkWithEndpoints[],
  pageArtifactId: string
): IssueParent | null {
  const link = links.find(
    (candidate) =>
      candidate.linkType === LinkType.Produces &&
      candidate.targetId === pageArtifactId &&
      isIssue(candidate.source) &&
      candidate.source.slug !== null
  );
  const slug = link?.source.slug;
  if (!(link && slug)) {
    return null;
  }
  return { slug, title: link.source.name, href: hosts.documentHref(slug) };
}

export function issueLinkedWorkBranches(
  hosts: IssueLinkHosts,
  links: readonly ArtifactLinkWithEndpoints[],
  pageArtifactId: string
): LinkedWorkBranch[] {
  const seen = new Set<string>();
  const branches: LinkedWorkBranch[] = [];
  for (const link of links) {
    const far = link.sourceId === pageArtifactId ? link.target : link.source;
    if (far.type !== ArtifactType.Branch || seen.has(far.id)) {
      continue;
    }
    seen.add(far.id);
    const measurements = far.branch?.measurements;
    const pullRequest = linkedBranchPullRequest(far, measurements);
    const repoFullName = pullRequest?.repositoryFullName ?? null;
    branches.push({
      key: far.id,
      name: far.branch?.branchName ?? far.name,
      href: hosts.branchHref(far),
      repoShortName: repoFullName
        ? (normalizeRepoFullName(repoFullName).split("/").at(-1) ?? null)
        : null,
      pullRequest: pullRequest
        ? {
            number: pullRequest.number,
            title: pullRequest.title,
            state: pullRequest.prState,
            url: pullRequest.htmlUrl,
          }
        : null,
      ...linkedBranchChecks(
        far.branch?.currentPullRequest?.checksStatus ?? null,
        measurements
      ),
      additions: measurements?.additions ?? null,
      deletions: measurements?.deletions ?? null,
    });
  }
  return branches;
}

function linkedBranchChecks(
  rollupStatus: ChecksStatus | null,
  measurements: ArtifactLinkBranchMeasurements | undefined
): BranchChecksRollup {
  if (measurements) {
    return {
      checksStatus: measurements.checksStatus,
      checksPassed: measurements.checksPassed,
      checksTotal: measurements.checksTotal,
    };
  }
  return { checksStatus: rollupStatus, checksPassed: null, checksTotal: null };
}

function linkedBranchPullRequest(
  far: ArtifactLinkEndpoint,
  measurements: ArtifactLinkBranchMeasurements | undefined
): ArtifactLinkMeasuredPullRequest | null {
  if (measurements?.pullRequest) {
    return measurements.pullRequest;
  }
  const pointer = far.branch?.currentPullRequest ?? null;
  return pointer
    ? {
        number: pointer.number,
        title: pointer.title ?? null,
        prState: pointer.prState,
        htmlUrl: pointer.htmlUrl ?? null,
        repositoryFullName: pointer.repositoryFullName ?? null,
      }
    : null;
}

function isIssue(endpoint: ArtifactLinkEndpoint): boolean {
  return (
    endpoint.type === ArtifactType.Document &&
    endpoint.subtype === ArtifactSubtype.Feature
  );
}

function endpointHref(
  hosts: IssueLinkHosts,
  endpoint: ArtifactLinkEndpoint
): string | null {
  switch (endpoint.type) {
    case ArtifactType.Document:
      return endpoint.slug ? hosts.documentHref(endpoint.slug) : null;
    default:
      return null;
  }
}
