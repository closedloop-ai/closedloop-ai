import type { AgentComponentInvocationReadRow } from "./agent-component-invocation";

export const AGENT_COMPONENT_INVOCATION_SESSION_TREE_PAGE_ROWS = 1000;

export const AGENT_COMPONENT_INVOCATION_SESSION_TREE_MAX_PAGES = 100;

export type AgentComponentInvocationSessionTreePage = {
  items: AgentComponentInvocationReadRow[];
  total: number;
  nextCursor?: string;
};

export type AgentComponentInvocationSessionTreeRequest = {
  sessionId: string;
  cursor?: string;
};

export type AgentComponentInvocationSessionTreeBound = {
  maxPages: number;
  droppedCount: number;
  truncated: boolean;
};

export type AgentComponentInvocationSessionTreeCursor = {
  sequence: number;
  externalInvocationId: string;
  id: string;
};

const CURSOR_SEPARATOR = String.fromCharCode(31);

export function agentComponentInvocationSessionTreeBound(
  total: number,
  gathered: number,
  maxPages: number = AGENT_COMPONENT_INVOCATION_SESSION_TREE_MAX_PAGES
): AgentComponentInvocationSessionTreeBound {
  const droppedCount = Math.max(0, total - gathered);
  return { maxPages, droppedCount, truncated: droppedCount > 0 };
}

export function encodeAgentComponentInvocationSessionTreeCursor(
  cursor: AgentComponentInvocationSessionTreeCursor
): string {
  const raw = [
    String(cursor.sequence),
    cursor.externalInvocationId,
    cursor.id,
  ].join(CURSOR_SEPARATOR);
  return Buffer.from(raw, "utf8").toString("base64url");
}

export function decodeAgentComponentInvocationSessionTreeCursor(
  raw: string | null | undefined
): AgentComponentInvocationSessionTreeCursor | null {
  if (typeof raw !== "string" || raw.length === 0) {
    return null;
  }
  const parts = Buffer.from(raw, "base64url")
    .toString("utf8")
    .split(CURSOR_SEPARATOR);
  if (parts.length !== 3) {
    return null;
  }
  const [rawSequence, externalInvocationId, id] = parts;
  const sequence = Number(rawSequence);
  if (
    !Number.isSafeInteger(sequence) ||
    externalInvocationId === undefined ||
    externalInvocationId.length === 0 ||
    id === undefined ||
    id.length === 0
  ) {
    return null;
  }
  return { sequence, externalInvocationId, id };
}
