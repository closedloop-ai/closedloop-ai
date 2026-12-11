import type { JsonObject } from "@repo/api/src/types/common";
import {
  type ArtifactRepositoryEntry,
  type ArtifactRepositorySnapshot,
  artifactRepositorySnapshotSchema,
  RepositoryRole,
  type RepositorySelectionInput,
  SnapshotSource,
} from "@repo/api/src/types/document";
import { log } from "@repo/observability/log";
import { loadProjectRepoDefaults } from "@/app/projects/repository-resolver";

function emptySnapshot(): ArtifactRepositorySnapshot {
  return {
    repositories: [],
    source: SnapshotSource.None,
    createdAt: new Date().toISOString(),
  };
}

export async function buildSnapshotFromProjectDefaults(
  projectId: string,
  organizationId: string,
  projectSettings: JsonObject
): Promise<ArtifactRepositorySnapshot> {
  const defaults = await loadProjectRepoDefaults({
    projectId,
    organizationId,
    projectSettings,
  });

  if (!defaults) {
    return emptySnapshot();
  }

  const { override, primary, teamRepos } = defaults;
  const fullNameByRepoId = new Map(
    teamRepos.map((r) => [r.installationRepositoryId, r.repository.fullName])
  );
  fullNameByRepoId.set(override.primaryRepoId, primary.fullName);

  const additionalFullNames = override.selectedRepoIds
    .filter((id) => id !== override.primaryRepoId)
    .map((id) => fullNameByRepoId.get(id))
    .filter((fullName): fullName is string => Boolean(fullName));

  const repositories: ArtifactRepositoryEntry[] = [
    {
      fullName: primary.fullName,
      role: RepositoryRole.Primary,
      position: 0,
    },
    ...additionalFullNames.map<ArtifactRepositoryEntry>((fullName, index) => ({
      fullName,
      role: RepositoryRole.Additional,
      position: index + 1,
    })),
  ];

  return {
    repositories,
    source: SnapshotSource.ProjectDefaults,
    createdAt: new Date().toISOString(),
  };
}

export function buildSnapshotFromRepositorySelection(
  input: RepositorySelectionInput
): ArtifactRepositorySnapshot {
  const repositories: ArtifactRepositoryEntry[] = [
    {
      fullName: input.primary.fullName,
      role: RepositoryRole.Primary,
      position: 0,
      ...(input.primary.branch ? { branch: input.primary.branch } : {}),
    },
    ...(input.additional ?? []).map<ArtifactRepositoryEntry>((repo, index) => ({
      fullName: repo.fullName,
      role: RepositoryRole.Additional,
      position: index + 1,
      ...(repo.branch ? { branch: repo.branch } : {}),
    })),
  ];

  return {
    repositories,
    source: SnapshotSource.LoopSelection,
    createdAt: new Date().toISOString(),
  };
}

export function inheritSnapshotFromParent(
  parentSnapshot: ArtifactRepositorySnapshot
): ArtifactRepositorySnapshot {
  return {
    repositories: parentSnapshot.repositories,
    source: SnapshotSource.ParentArtifact,
    createdAt: new Date().toISOString(),
  };
}

export function parseStoredSnapshot(
  value: unknown
): ArtifactRepositorySnapshot | null {
  const parsed = artifactRepositorySnapshotSchema.safeParse(value);
  if (!parsed.success) {
    log.warn("Failed to parse stored repository_snapshot", {
      issues: parsed.error.issues,
    });
    return null;
  }
  return parsed.data;
}
