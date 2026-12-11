import type {
  BatchUpdateArtifactPriorityRequest,
  ExpectedPriorityById,
  UpdateArtifactPriorityRequest,
} from "@repo/api/src/types/artifact-priority-mutation";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { BatchMutationResponse } from "@repo/api/src/types/batch-mutation-result";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { BatchPriorityArtifactKind } from "@repo/api/src/types/batch-priority-kind";
import type { Priority } from "@repo/api/src/types/common";

export type BulkUpdateSessionPriorityInput = {
  ids: readonly string[];
  priority: Priority | null;
  expectedPriorityById: Readonly<ExpectedPriorityById>;
};

export type AgentSessionBulkPriorityWrite = {
  bulkUpdatePriority?(
    input: BulkUpdateSessionPriorityInput
  ): Promise<BatchMutationResponse>;
};

export type AgentSessionPriorityTransport = {
  post?<T>(path: string, body: unknown): Promise<T>;
};

export function httpAgentSessionPriorityWrites(
  api: AgentSessionPriorityTransport & {
    patch?<T>(path: string, body: unknown): Promise<T>;
  }
): AgentSessionBulkPriorityWrite & {
  updatePriority?(
    id: string,
    input: UpdateArtifactPriorityRequest
  ): Promise<void>;
} {
  const { patch, post } = api;
  return {
    ...(patch
      ? {
          updatePriority: async (
            id: string,
            input: UpdateArtifactPriorityRequest
          ) => {
            await patch(`/agent-sessions/${id}`, input);
          },
        }
      : {}),
    ...(post
      ? {
          bulkUpdatePriority: (input: BulkUpdateSessionPriorityInput) => {
            const body: BatchUpdateArtifactPriorityRequest = {
              kind: BatchPriorityArtifactKind.Session,
              documentIds: [...input.ids],
              expectedPriorityById: { ...input.expectedPriorityById },
              priority: input.priority,
              surface: ArtifactStatusEditSurface.Bulk,
            };
            return post<BatchMutationResponse>(
              `${BatchMutationRoute.DocumentsUpdatePriority}/v2`,
              body
            );
          },
        }
      : {}),
  };
}
