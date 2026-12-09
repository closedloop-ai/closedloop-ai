import type { AgentComponentInvocationAncestry } from "@repo/api/src/types/agent-component-invocation-ancestry";
import type {
  AgentComponentInvocationSessionTreePage,
  AgentComponentInvocationSessionTreeRequest,
} from "@repo/api/src/types/agent-component-invocation-session-tree";
import { decodeAgentComponentInvocationSessionTreeCursor } from "@repo/api/src/types/agent-component-invocation-session-tree";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import { toLocalInvocationReadRow } from "../dashboard/local-invocation-read.js";
import { coerceNonEmptyString } from "./shared-agent-sessions-query.js";

export async function getSharedAgentSessionInvocationTree(
  source: AgentSessionSyncSource | null | undefined,
  request: Partial<AgentComponentInvocationSessionTreeRequest> &
    Record<string, unknown>
): Promise<AgentComponentInvocationSessionTreePage | null> {
  const sessionId = coerceNonEmptyString(request.sessionId);
  if (sessionId === null) {
    return null;
  }
  const rawCursor = coerceNonEmptyString(request.cursor);
  const after =
    rawCursor === null
      ? undefined
      : decodeAgentComponentInvocationSessionTreeCursor(rawCursor);
  if (rawCursor !== null && after === null) {
    return null;
  }
  if (!source?.loadSessionInvocationTree) {
    return null;
  }
  const read = await source.loadSessionInvocationTree({
    sessionId,
    ...(after === undefined || after === null ? {} : { after }),
  });
  if (!read) {
    return null;
  }
  return {
    items: read.rows.map((row) =>
      toLocalInvocationReadRow(row, SESSION_TREE_NO_ANCESTRY)
    ),
    total: read.total,
    ...(read.nextCursor === undefined ? {} : { nextCursor: read.nextCursor }),
  };
}

const SESSION_TREE_NO_ANCESTRY: ReadonlyMap<
  string,
  AgentComponentInvocationAncestry
> = new Map();
