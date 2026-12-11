import {
  isItemScopedSessionMeshForbiddenCode,
  sessionMeshForbiddenBodyValidator,
  sessionMeshPublishResponseValidator,
} from "@repo/api/src/types/session-mesh";
import { z } from "zod";

export class SessionMeshCloudError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(status: number, code: string | null = null) {
    super(`Session Mesh cloud returned ${status}`);
    this.status = status;
    this.code = code;
  }
}

export function isItemScopedSessionMeshRejection(error: unknown): boolean {
  if (!(error instanceof SessionMeshCloudError)) {
    return false;
  }
  if (error.status === 400) {
    return true;
  }
  return (
    error.status === 403 && isItemScopedSessionMeshForbiddenCode(error.code)
  );
}

const removedResponse = z.object({ removed: z.number().int().nonnegative() });
const presenceResponse = z.object({
  presence: z.object({ agentId: z.string() }),
});
const feedbackResponse = z.object({
  event: z.object({ id: z.string().min(1) }),
});
const updatedResponse = z.object({ updated: z.number().int().nonnegative() });

export function assertSessionMeshResponse(
  path: string,
  method: string,
  response: unknown
): void {
  if (method === "DELETE") {
    removedResponse.parse(response);
    return;
  }
  if (path === "/session-mesh/messages") {
    sessionMeshPublishResponseValidator.parse(response);
    return;
  }
  if (path === "/session-mesh/presence") {
    presenceResponse.parse(response);
    return;
  }
  if (path === "/session-mesh/feedback") {
    feedbackResponse.parse(response);
    return;
  }
  updatedResponse.parse(response);
}

export function parseSessionMeshForbiddenCode(text: string): string | null {
  try {
    const parsed = sessionMeshForbiddenBodyValidator.safeParse(
      JSON.parse(text)
    );
    return parsed.success ? parsed.data.code : null;
  } catch {
    return null;
  }
}

export function sessionMeshAbandonedOperationDetail(
  item: { id: string; path: string; method: string; body?: unknown },
  error: unknown
): string {
  const agents = abandonedOperationAgent.safeParse(item.body);
  const agent = agents.success
    ? (agents.data.authorAgentId ?? agents.data.agentId)
    : undefined;
  const code = error instanceof SessionMeshCloudError ? error.code : null;
  return `Session Mesh abandoned operation detail: endpoint=${item.method} ${item.path} agent=${agent ?? "none"} operation=${item.id} code=${code ?? "none"}`;
}

const abandonedOperationAgent = z.object({
  authorAgentId: z.string().optional(),
  agentId: z.string().optional(),
});
