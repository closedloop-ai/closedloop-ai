"use client";

import type {
  ArtifactCollaboratorBatchResponse,
  ArtifactCollaboratorEntry,
  CollaboratorArtifactType,
} from "@repo/api/src/types/artifact-collaborators";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { useApiAdapter } from "../api/provider";
import { useApiClient } from "../api/use-api-client";
import { useAuthSnapshot } from "../auth/use-auth-snapshot";
import {
  type ArtifactCommentsCollection,
  artifactCommentKeys,
} from "../comments/artifact-comments-cache";
import { readArtifactCollaborators } from "../lib/artifact-collaborators";
import { useIncrementalBatchRead } from "./use-incremental-batch-read";

export function useArtifactCollaborators({
  artifactType,
  artifactIds,
  commentCountOnly = false,
  enabled = true,
}: {
  artifactType: CollaboratorArtifactType;
  artifactIds: readonly string[];
  commentCountOnly?: boolean;
  enabled?: boolean;
}) {
  const api = useApiClient();
  const { orgId, userId } = useAuthSnapshot();
  const { deploymentId } = useApiAdapter();
  const queryScope = useMemo(
    () =>
      commentCountOnly
        ? [deploymentId, orgId, userId, "comment-counts"]
        : [deploymentId, orgId, userId],
    [commentCountOnly, deploymentId, orgId, userId]
  );
  return useArtifactCollaboratorSource({
    artifactType,
    artifactIds,
    enabled,
    queryScope,
    read: (ids) =>
      commentCountOnly
        ? readArtifactCollaborators(api, artifactType, ids, {
            commentCountOnly,
          })
        : readArtifactCollaborators(api, artifactType, ids),
  });
}

export function useArtifactCollaboratorSource({
  artifactType,
  artifactIds,
  enabled = true,
  queryScope,
  read,
  queryClient,
}: {
  artifactType: CollaboratorArtifactType;
  artifactIds: readonly string[];
  enabled?: boolean;
  queryScope: readonly unknown[];
  read: (
    ids: readonly string[]
  ) => Promise<ArtifactCollaboratorBatchResponse | null | undefined>;
  queryClient?: QueryClient;
}) {
  const client = useQueryClient(queryClient);
  const query = useIncrementalBatchRead<
    ArtifactCollaboratorEntry,
    ReadonlyMap<string, ArtifactCollaboratorEntry>
  >({
    artifactIds,
    enabled,
    queryScope: ["artifact-collaborators", ...queryScope, artifactType],
    read: async (ids) => {
      const response = await read(ids);
      return new Map(
        response?.results.map((entry) => [entry.artifactId, entry])
      );
    },
    fromValues: (values) => values,
    toValues: (values) => values,
    queryClient: client,
  });
  const idKey = JSON.stringify([...new Set(artifactIds)].sort());
  const ids = useMemo<string[]>(() => JSON.parse(idKey), [idKey]);
  const queryKey = useMemo(
    () => ["artifact-collaborators", ...queryScope, artifactType, ids] as const,
    [queryScope, artifactType, ids]
  );
  useEffect(() => {
    if (!enabled || ids.length === 0) {
      return;
    }
    const cohort = new Set(ids);
    return client.getQueryCache().subscribe((event) => {
      if (
        event.type !== "updated" ||
        event.action.type !== "success" ||
        event.query.queryKey[0] !== artifactCommentKeys.all[0]
      ) {
        return;
      }
      const collection = event.query.state.data as
        | ArtifactCommentsCollection
        | undefined;
      if (collection?.artifactId && cohort.has(collection.artifactId)) {
        client.invalidateQueries({ queryKey, exact: true });
      }
    });
  }, [client, enabled, ids, queryKey]);
  return query;
}
