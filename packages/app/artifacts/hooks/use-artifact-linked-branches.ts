"use client";

import type { ArtifactLinkedBranch } from "@repo/api/src/types/artifact-linked-branches";
import { artifactLinkKeys } from "@repo/app/documents/hooks/use-artifact-links";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { useIncrementalBatchRead } from "@repo/app/shared/hooks/use-incremental-batch-read";
import { usePagedListIdentity } from "@repo/app/shared/hooks/use-paged-list-source";
import { useCallback, useMemo } from "react";
import { readArtifactLinkedBranches } from "../lib/artifact-linked-branches";

export function useArtifactLinkedBranches(
  artifactIds: readonly string[],
  enabled: boolean
) {
  const api = useApiClient();
  const identity = usePagedListIdentity();
  const scopeKey = `${identity.deploymentId}:${identity.orgId}`;
  const settled = useMemo(
    () => ({ scopeKey, ids: new Set<string>() }),
    [scopeKey]
  );
  const query = useIncrementalBatchRead<
    readonly ArtifactLinkedBranch[],
    ReadonlyMap<string, readonly ArtifactLinkedBranch[]>
  >({
    artifactIds,
    enabled,
    queryScope: [
      ...artifactLinkKeys.linkedBranches(),
      identity.deploymentId,
      identity.orgId,
    ],
    read: async (ids) => {
      const branches = await readArtifactLinkedBranches(api, ids);
      for (const id of ids) {
        settled.ids.add(id);
      }
      return branches;
    },
    fromValues: (values) => values,
    toValues: (values) => values,
  });
  const hasSettledRead = useCallback(
    (artifactId: string) => settled.ids.has(artifactId),
    [settled]
  );
  return {
    data: query.data,
    isFetching: query.isFetching,
    hasSettledRead,
  };
}
