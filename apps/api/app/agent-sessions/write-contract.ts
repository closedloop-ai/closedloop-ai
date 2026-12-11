import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import {
  type AgentSessionBulkAssignField as SharedAgentSessionBulkAssignField,
  AgentSessionBulkAssignField as SharedAgentSessionBulkAssignFieldValue,
} from "@repo/api/src/types/agent-session-bulk-assign";
import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { Priority } from "@repo/api/src/types/common";
import type { SessionStatus } from "@repo/api/src/types/session-status";

export const AGENT_SESSION_BULK_ASSIGN_MAX_IDS = 500;

export const AgentSessionBulkAssignField =
  SharedAgentSessionBulkAssignFieldValue;
export type AgentSessionBulkAssignField = SharedAgentSessionBulkAssignField;

export type AgentSessionCreateRequest = {
  computeTargetId: string;
  externalSessionId: string;
  name?: string;
  status?: SessionStatus;
  projectId?: string | null;
  ownerUserId?: string | null;
  harness?: string;
  repositoryFullName?: string | null;
  startedAt?: string;
};

export type AgentSessionCreateResponse = {
  session: AgentSessionListItem;
  created: boolean;
};

export type AgentSessionUpdateRequest = {
  name?: string;
  status?: SessionStatus;
  projectId?: string | null;
  priority?: Priority | null;
  expectedPriority?: Priority | null;
  expectedName?: string;
  expectedStatus?: SessionStatus;
  expectedProjectId?: string | null;
  surface?: ArtifactStatusEditSurface;
};

export type AgentSessionUpdateResponse = {
  session: AgentSessionListItem;
};

export type AgentSessionBulkAssignRequest = {
  sessionIds: string[];
  field: AgentSessionBulkAssignField;
  value: string | null;
};

export type AgentSessionBulkAssignResponse = {
  field: AgentSessionBulkAssignField;
  assignedCount: number;
  sessions: AgentSessionListItem[];
};
