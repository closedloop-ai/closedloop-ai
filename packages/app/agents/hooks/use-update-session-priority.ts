"use client";

import type { ArtifactPriorityEditSurface } from "@repo/api/src/types/priority-contract";
import { QueryClient, QueryClientContext } from "@tanstack/react-query";
import { useContext, useMemo } from "react";
import {
  type ArtifactPriorityMutation,
  useArtifactPriorityMutation,
} from "../../shared/hooks/use-artifact-priority-mutation";
import type { MutationToastOptions } from "../../shared/query/query-client";
import {
  useAgentSessionsDataSource,
  useAgentSessionsDataSourceOptional,
} from "../data-source/provider";
import {
  agentSessionDetailRowFilter,
  agentSessionKeys,
} from "./agent-session-keys";

export function useUpdateSessionPriority(
  surface: ArtifactPriorityEditSurface,
  toast?: MutationToastOptions
): ArtifactPriorityMutation {
  const dataSource = useAgentSessionsDataSource();
  return useArtifactPriorityMutation({
    queryKeyRoots: SESSION_PRIORITY_QUERY_KEY_ROOTS,
    surface,
    toast,
    write: dataSource.updatePriority?.bind(dataSource),
  });
}

export function useUpdateSessionPriorityOptional(
  surface: ArtifactPriorityEditSurface | undefined,
  toast?: MutationToastOptions
): ArtifactPriorityMutation | null {
  const dataSource = useAgentSessionsDataSourceOptional();
  const ambientQueryClient = useContext(QueryClientContext);
  const fallbackQueryClient = useMemo(() => new QueryClient(), []);
  const write = dataSource?.updatePriority?.bind(dataSource);
  const mutation = useArtifactPriorityMutation({
    queryClient: ambientQueryClient ?? fallbackQueryClient,
    queryKeyRoots: SESSION_PRIORITY_QUERY_KEY_ROOTS,
    surface,
    toast,
    write,
  });
  return write && ambientQueryClient ? mutation : null;
}

const SESSION_PRIORITY_QUERY_KEY_ROOTS = [
  agentSessionKeys.lists(),
  agentSessionKeys.pageDataRoot(),
  agentSessionDetailRowFilter,
] as const;
