"use client";

import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  type QueryKey,
  type UseMutationResult,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useOrgScopeGuard } from "../../shared/hooks/use-org-scope-guard";
import {
  type ArtifactCacheRoot,
  resolveArtifactCacheRoot,
} from "../../shared/lib/artifact-cache-roots";
import { patchCachedSessionName } from "../../shared/lib/patch-cached-session-name";
import { toastMutationError } from "../../shared/query/query-client";
import { useAgentSessionsDataSource } from "../data-source/provider";
import {
  agentSessionDetailRowFilter,
  agentSessionKeys,
} from "./agent-session-keys";

export type RenameSessionVariables = {
  sessionId: string;
  name: string;
  expectedName?: string;
  recoverableErrorOwner?: () => boolean;
};

type SessionNameCacheSnapshot = {
  org: string | null;
  entries: readonly [QueryKey, unknown][];
};

export type RenameSessionMutation = UseMutationResult<
  void,
  unknown,
  RenameSessionVariables,
  SessionNameCacheSnapshot
>;

export function useRenameSession(
  surface: ArtifactStatusEditSurface
): RenameSessionMutation {
  const dataSource = useAgentSessionsDataSource();
  const write = dataSource.renameSession?.bind(dataSource);
  const queryClient = useQueryClient();
  const orgScope = useOrgScopeGuard();
  const queryKeyRoots: readonly ArtifactCacheRoot[] = [
    agentSessionKeys.lists(),
    agentSessionKeys.pageDataRoot(),
    agentSessionDetailRowFilter,
  ];
  return useMutation<
    void,
    unknown,
    RenameSessionVariables,
    SessionNameCacheSnapshot
  >({
    mutationFn: async ({ sessionId, name, expectedName }) => {
      if (!write) {
        throw new Error("This data source cannot rename a session");
      }
      await write(sessionId, {
        name,
        ...(expectedName === undefined ? {} : { expectedName }),
        surface,
      });
    },
    onMutate: async ({ sessionId, name }) => {
      const org = orgScope.capture();
      const filters = queryKeyRoots.map((root) =>
        resolveArtifactCacheRoot(root, sessionId)
      );
      await Promise.all(
        filters.map((filter) => queryClient.cancelQueries(filter))
      );
      if (!orgScope.isStillCurrent(org)) {
        return { entries: [], org };
      }
      const snapshot = filters.flatMap((filter) =>
        queryClient.getQueriesData(filter)
      );
      for (const filter of filters) {
        queryClient.setQueriesData(filter, (cached) =>
          patchCachedSessionName(cached, sessionId, name)
        );
      }
      return { entries: snapshot, org };
    },
    onError: (error, variables, context) => {
      if (variables.recoverableErrorOwner?.() === false) {
        toastMutationError(error);
      }
      if (!(context && orgScope.isStillCurrent(context.org))) {
        return;
      }
      for (const [queryKey, cached] of context.entries) {
        queryClient.setQueryData(queryKey, cached);
      }
    },
    onSettled: (_data, _error, { sessionId }, context) => {
      if (context && !orgScope.isStillCurrent(context.org)) {
        return;
      }
      for (const root of queryKeyRoots) {
        queryClient.invalidateQueries(
          resolveArtifactCacheRoot(root, sessionId)
        );
      }
    },
  });
}
