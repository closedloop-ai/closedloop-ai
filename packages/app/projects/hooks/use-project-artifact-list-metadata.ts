"use client";

import { type Artifact, ArtifactType } from "@repo/api/src/types/artifact";
import type { ArtifactCollaboratorEntry } from "@repo/api/src/types/artifact-collaborators";
import { useMemo } from "react";
import { useRelatedSessionsPage } from "../../documents/hooks/use-related-sessions";
import { useArtifactCollaborators } from "../../shared/hooks/use-artifact-collaborators";
import {
  type ProjectArtifactReadModel,
  visibleProjectArtifacts,
} from "../lib/project-artifact-read-model";

export function useProjectArtifactListMetadata({
  model,
  visibleArtifactIds,
  includePeople,
  includePeopleDetail,
  includeRelatedSessions,
}: {
  model: ProjectArtifactReadModel;
  visibleArtifactIds: readonly string[];
  includePeople: boolean;
  includePeopleDetail?: boolean;
  includeRelatedSessions: boolean;
}) {
  return useProjectArtifactMetadata({
    artifacts: visibleProjectArtifacts(model, visibleArtifactIds),
    includePeople,
    includePeopleDetail,
    includeRelatedSessions,
  });
}

export function useProjectArtifactMetadata({
  artifacts,
  includePeople,
  includePeopleDetail = true,
  includeRelatedSessions,
}: {
  artifacts: readonly Pick<Artifact, "id" | "type">[];
  includePeople: boolean;
  includePeopleDetail?: boolean;
  includeRelatedSessions: boolean;
}) {
  const countOnly = includePeopleDetail ? {} : { commentCountOnly: true };
  const idsForType = (type: ArtifactType) =>
    artifacts
      .filter((artifact) => artifact.type === type)
      .map((artifact) => artifact.id);
  const documents = useArtifactCollaborators({
    artifactType: ArtifactType.Document,
    artifactIds: idsForType(ArtifactType.Document),
    ...countOnly,
    enabled: includePeople,
  });
  const branches = useArtifactCollaborators({
    artifactType: ArtifactType.Branch,
    artifactIds: idsForType(ArtifactType.Branch),
    ...countOnly,
    enabled: includePeople,
  });
  const sessions = useArtifactCollaborators({
    artifactType: ArtifactType.Session,
    artifactIds: idsForType(ArtifactType.Session),
    enabled: includePeople,
  });
  const deployments = useArtifactCollaborators({
    artifactType: ArtifactType.Deployment,
    artifactIds: idsForType(ArtifactType.Deployment),
    ...countOnly,
    enabled: includePeople,
  });
  const relatedSessions = useRelatedSessionsPage(
    artifacts
      .filter((artifact) => artifact.type !== ArtifactType.Session)
      .map((artifact) => artifact.id),
    includeRelatedSessions
  );
  const peopleByArtifactId = useMemo(() => {
    const merged = new Map<string, ArtifactCollaboratorEntry>();
    for (const source of [
      documents.data,
      branches.data,
      sessions.data,
      deployments.data,
    ]) {
      for (const [id, entry] of source ?? []) {
        merged.set(id, entry);
      }
    }
    return merged;
  }, [documents.data, branches.data, sessions.data, deployments.data]);
  return {
    peopleByArtifactId,
    peopleReads: { documents, branches, sessions, deployments },
    relatedSessions,
  };
}
