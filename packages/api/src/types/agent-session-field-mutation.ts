import type { ArtifactStatusEditSurface } from "./artifact-status-contract.js";
import type { JsonObject } from "./common.ts";
import {
  DocumentStatusMutationErrorCode,
  type DocumentStatusMutationStaleStatus,
  STALE_STATUS_CONFLICT_MESSAGE,
} from "./document-status-mutation.ts";
import { Status, type StatusCode } from "./result.ts";

export const AgentSessionFieldMutationErrorCode = {
  StaleName: "stale_name",
  StaleStatus: DocumentStatusMutationErrorCode.StaleStatus,
  StaleProjectId: "stale_project_id",
} as const;
export type AgentSessionFieldMutationErrorCode =
  (typeof AgentSessionFieldMutationErrorCode)[keyof typeof AgentSessionFieldMutationErrorCode];

export type AgentSessionStaleName = JsonObject & {
  documentId: string;
  currentName: string;
  expectedName: string;
};

export type AgentSessionStaleProjectId = JsonObject & {
  documentId: string;
  currentProjectId: string | null;
  expectedProjectId: string | null;
};

export type AgentSessionFieldMutationErrorDetails = JsonObject & {
  staleNames?: AgentSessionStaleName[];
  staleStatuses?: DocumentStatusMutationStaleStatus[];
  staleProjectIds?: AgentSessionStaleProjectId[];
};

export type AgentSessionFieldMutationError = {
  status: StatusCode;
  code: AgentSessionFieldMutationErrorCode;
  message: string;
  details: AgentSessionFieldMutationErrorDetails;
};

export type AgentSessionStaleFields = {
  name?: AgentSessionStaleName;
  status?: DocumentStatusMutationStaleStatus;
  projectId?: AgentSessionStaleProjectId;
};

export function staleSessionFieldsConflict(
  stale: AgentSessionStaleFields
): AgentSessionFieldMutationError | null {
  const first = firstStaleField(stale);
  if (!first) {
    return null;
  }
  return {
    status: Status.Conflict,
    code: first.code,
    message: first.message,
    details: {
      ...(stale.name ? { staleNames: [stale.name] } : {}),
      ...(stale.status ? { staleStatuses: [stale.status] } : {}),
      ...(stale.projectId ? { staleProjectIds: [stale.projectId] } : {}),
    },
  };
}

function firstStaleField(
  stale: AgentSessionStaleFields
): { code: AgentSessionFieldMutationErrorCode; message: string } | null {
  if (stale.name) {
    return {
      code: AgentSessionFieldMutationErrorCode.StaleName,
      message: "One or more sessions changed before the name update",
    };
  }
  if (stale.status) {
    return {
      code: AgentSessionFieldMutationErrorCode.StaleStatus,
      message: STALE_STATUS_CONFLICT_MESSAGE,
    };
  }
  if (stale.projectId) {
    return {
      code: AgentSessionFieldMutationErrorCode.StaleProjectId,
      message: "One or more sessions changed before the project update",
    };
  }
  return null;
}

export type RenameAgentSessionRequest = {
  name: string;
  expectedName?: string;
  surface?: ArtifactStatusEditSurface;
};

export type ReassignAgentSessionProjectRequest = {
  projectId: string | null;
  expectedProjectId?: string | null;
};
