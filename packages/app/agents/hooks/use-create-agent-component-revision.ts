"use client";

import {
  type CreateAgentComponentRevisionRequest,
  type CreateAgentComponentRevisionResponse,
  createAgentComponentRevisionResponseSchema,
} from "@repo/api/src/types/agent-component-revision";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import { agentComponentKeys } from "./use-agent-components";

export function useCreateAgentComponentRevision(slug: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<
    CreateAgentComponentRevisionResponse,
    Error,
    CreateAgentComponentRevisionRequest
  >({
    mutationFn: async (request) => {
      const body = await apiClient.post<unknown>(
        `/agent-components/${encodeURIComponent(slug)}/versions`,
        request
      );
      return createAgentComponentRevisionResponseSchema.parse(body);
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: agentComponentKeys.details(),
        predicate: (query) => query.queryKey.at(-1) === slug,
      }),
  });
}
