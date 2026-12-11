"use client";

import {
  type AgentSessionDetail,
  type SessionLinkedArtifact,
  SessionPrLifecycleStatus,
} from "@repo/api/src/types/agent-session";
import {
  type ArtifactLinkEndpoint,
  type ArtifactLinkWithEndpoints,
  ArtifactSubtype,
  ArtifactType,
} from "@repo/api/src/types/artifact";
import { DocumentType } from "@repo/api/src/types/document";
// Sessions -> github: the github slice owns the canonical pull request
// lifecycle labels.
import {
  PullRequestLifecycle,
  PullRequestLifecycleLabels,
  pullRequestLifecycleLabel,
} from "@repo/app/github/lib/pull-request-lifecycle";
import type { LinkedArtifactTableGroup } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-linked-artifacts-table";
import {
  type LinkedArtifactExtraRow,
  linkedArtifactGroupKey,
  linkedArtifactGroups,
  linkedArtifactIcon,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/linked-artifact-groups";
import { resolveSessionRepositoryFullName } from "../../lib/session-repository-label";
import {
  getPullRequestHref,
  pullRequestSubject,
  toTitleCase,
} from "./session-pull-request-links";

export type SessionLinkedArtifactHosts = {
  session: AgentSessionDetail;
  buildArtifactHref?: (artifact: SessionLinkedArtifact) => string | null;
  getBranchHref?: (branchArtifactId: string) => string;
};

export function sessionLinkedArtifactGroups(
  { buildArtifactHref, getBranchHref, session }: SessionLinkedArtifactHosts,
  links: readonly ArtifactLinkWithEndpoints[],
  extraRows: readonly LinkedArtifactExtraRow[] = []
): LinkedArtifactTableGroup[] {
  return linkedArtifactGroups({
    extraPullRequests: sessionExtraPullRequests(session),
    extraRows,
    hrefFor: (endpoint) =>
      endpointHref(endpoint, buildArtifactHref, getBranchHref),
    links,
    pageArtifactId: session.id,
    pullRequestStatus: pullRequestLifecycleLabel,
  });
}

function endpointHref(
  endpoint: ArtifactLinkEndpoint,
  buildArtifactHref: SessionLinkedArtifactHosts["buildArtifactHref"],
  getBranchHref: SessionLinkedArtifactHosts["getBranchHref"]
): string | null {
  switch (endpoint.type) {
    case ArtifactType.Document:
      return (
        buildArtifactHref?.({
          documentType: endpoint.subtype,
          id: endpoint.id,
          name: endpoint.name,
          role: null,
          slug: endpoint.slug,
        }) ?? null
      );
    case ArtifactType.Branch:
      return getBranchHref ? getBranchHref(endpoint.id) : null;
    default:
      return null;
  }
}

function sessionPullRequestStatusLabel(status: string): string | null {
  const raw = status.trim();
  switch (raw.toLowerCase()) {
    case "":
      return null;
    case SessionPrLifecycleStatus.Merged:
      return PullRequestLifecycleLabels[PullRequestLifecycle.Merged];
    case SessionPrLifecycleStatus.Closed:
      return PullRequestLifecycleLabels[PullRequestLifecycle.Closed];
    case SessionPrLifecycleStatus.Open:
      return PullRequestLifecycleLabels[PullRequestLifecycle.Open];
    default:
      return toTitleCase(raw);
  }
}

/**
 * ISS-13145: a session read with no resolved links (desktop Local mode) draws
 * the same table from its own payload: the linked artifacts (ISS-5617), every
 * branch it touched (ISS-8427) behind the host's branch link gate (ISS-5567),
 * and its pull requests (ISS-4898).
 */
export function sessionLocalLinkedArtifactGroups(
  hosts: SessionLinkedArtifactHosts
): LinkedArtifactTableGroup[] {
  return sessionLinkedArtifactGroups(
    hosts,
    [],
    [
      ...(hosts.session.linkedArtifacts ?? []).map((artifact) =>
        localArtifactRow(artifact, hosts.buildArtifactHref)
      ),
      ...sessionTouchedBranches(hosts.session).map((branch) =>
        localBranchRow(branch, hosts.getBranchHref)
      ),
    ]
  );
}

function sessionExtraPullRequests(session: AgentSessionDetail) {
  const repositoryFullName = resolveSessionRepositoryFullName(session);
  return (session.prs ?? []).map((pr) => ({
    href: getPullRequestHref(pr, repositoryFullName),
    number: String(pr.num).trim(),
    repositoryFullName,
    status: sessionPullRequestStatusLabel(pr.status),
    title: pullRequestSubject(pr),
  }));
}

function localArtifactRow(
  artifact: SessionLinkedArtifact,
  buildArtifactHref: SessionLinkedArtifactHosts["buildArtifactHref"]
): LinkedArtifactExtraRow {
  const endpoint = {
    subtype:
      artifact.documentType === DocumentType.Feature
        ? ArtifactSubtype.Feature
        : null,
    type: ArtifactType.Document,
  };
  return {
    group: linkedArtifactGroupKey(endpoint),
    row: {
      href: buildArtifactHref?.(artifact) ?? null,
      icon: linkedArtifactIcon(endpoint),
      key: `artifact:${artifact.id}`,
      linkIds: [],
      // The slug is drawn beside the name already, so it is not repeated.
      name: artifact.name ?? (artifact.slug ? "" : artifact.id),
      slug: artifact.slug,
    },
  };
}

/**
 * `branches` when the producer computed it, else the scalar pair, which may
 * name a branch with no route id; that branch still draws, inert.
 */
function sessionTouchedBranches(
  session: AgentSessionDetail
): { name: string; branchArtifactId: string | null }[] {
  if (session.branches) {
    return session.branches;
  }
  return session.branch
    ? [
        {
          branchArtifactId: session.branchArtifactId ?? null,
          name: session.branch,
        },
      ]
    : [];
}

function localBranchRow(
  branch: { name: string; branchArtifactId: string | null },
  getBranchHref: SessionLinkedArtifactHosts["getBranchHref"]
): LinkedArtifactExtraRow {
  const endpoint = { subtype: null, type: ArtifactType.Branch };
  return {
    group: linkedArtifactGroupKey(endpoint),
    row: {
      href:
        getBranchHref && branch.branchArtifactId
          ? getBranchHref(branch.branchArtifactId)
          : null,
      icon: linkedArtifactIcon(endpoint),
      key: `branch:${branch.branchArtifactId ?? branch.name}`,
      linkIds: [],
      name: branch.name,
      slug: null,
    },
  };
}
