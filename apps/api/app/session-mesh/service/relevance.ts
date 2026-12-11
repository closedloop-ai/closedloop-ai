import {
  SESSION_MESH_FALLBACK_DEFAULT_BRANCHES,
  type SessionMeshWorkspace,
} from "@repo/api/src/types/session-mesh";
import type { Prisma } from "@repo/database";

export function meshStringArray(value: Prisma.JsonValue): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function lineageValue(
  value: Prisma.JsonValue,
  key: string
): string | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const candidate = (value as Record<string, unknown>)[key];
  return typeof candidate === "string" ? candidate : undefined;
}

function lineageStrings(value: Prisma.JsonValue, key: string): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return [];
  }
  const candidate = (value as Record<string, unknown>)[key];
  return Array.isArray(candidate)
    ? candidate.filter((item): item is string => typeof item === "string")
    : [];
}

export function meshRelevanceFor(
  workspace: SessionMeshWorkspace,
  candidate: Pick<SessionMeshWorkspace, "paths" | "symbols"> & {
    lineage: Prisma.JsonValue;
  },
  lineage: Prisma.JsonValue,
  pullRequestHeadBranch?: string
): Record<string, unknown> | null {
  const pathOverlap = workspace.paths.filter((path) =>
    candidate.paths.includes(path)
  );
  const symbolOverlap = workspace.symbols.filter((symbol) =>
    candidate.symbols.includes(symbol)
  );
  const branch = lineageValue(lineage, "branch");
  const candidateBranch = lineageValue(candidate.lineage, "branch");
  const pullRequest = lineageValue(lineage, "pullRequest");
  const candidatePullRequest = lineageValue(candidate.lineage, "pullRequest");
  const artifactOverlap = lineageStrings(lineage, "artifactIds").filter((id) =>
    lineageStrings(candidate.lineage, "artifactIds").includes(id)
  );
  const blocksArtifacts = lineageStrings(lineage, "blocksArtifactIds").filter(
    (id) => lineageStrings(candidate.lineage, "artifactIds").includes(id)
  );
  const blockedByArtifacts = lineageStrings(
    candidate.lineage,
    "blocksArtifactIds"
  ).filter((id) => lineageStrings(lineage, "artifactIds").includes(id));
  const defaultBranch =
    lineageValue(lineage, "defaultBranch") ??
    lineageValue(candidate.lineage, "defaultBranch");
  const isDefaultBranch =
    branch !== undefined &&
    (defaultBranch === undefined
      ? SESSION_MESH_FALLBACK_DEFAULT_BRANCHES.includes(branch)
      : branch === defaultBranch);
  const sameBranch =
    branch !== undefined && branch === candidateBranch && !isDefaultBranch;
  const samePullRequest =
    (pullRequest !== undefined && pullRequest === candidatePullRequest) ||
    (pullRequestHeadBranch !== undefined &&
      pullRequestHeadBranch === candidateBranch);
  if (
    pathOverlap.length === 0 &&
    symbolOverlap.length === 0 &&
    !sameBranch &&
    !samePullRequest &&
    artifactOverlap.length === 0 &&
    blocksArtifacts.length === 0 &&
    blockedByArtifacts.length === 0
  ) {
    return null;
  }
  let rank = "shared_artifact";
  if (sameBranch || samePullRequest) {
    rank = "branch_or_pull_request";
  }
  if (pathOverlap.length || symbolOverlap.length) {
    rank = "overlap";
  }
  if (blocksArtifacts.length || blockedByArtifacts.length) {
    rank = "explicit_dependency";
  }
  return {
    rank,
    pathOverlap: pathOverlap.slice(0, 8),
    pathOverlapCount: pathOverlap.length,
    symbolOverlap: symbolOverlap.slice(0, 8),
    symbolOverlapCount: symbolOverlap.length,
    sameBranch,
    samePullRequest,
    artifactOverlap,
    blocksArtifacts,
    blockedByArtifacts,
  };
}
