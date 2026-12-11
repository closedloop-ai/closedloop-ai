import {
  AGENT_FAILED_STATUS_PATTERN,
  AGENT_SUCCESS_STATUS_PATTERN,
} from "@repo/api/src/agent-session-status";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { routableComponentSlug } from "@repo/api/src/types/agent-component-analytics";
import type {
  SyncedAgentSessionAgent,
  SyncedAgentSessionEvent,
} from "@repo/api/src/types/agent-session";
import type {
  AgentStatus,
  SessionAgent,
} from "@repo/app/agents/lib/session-types";

export type AgentTreeNode = {
  agent: SyncedAgentSessionAgent;
  children: AgentTreeNode[];
  depth: number;
  durationMs: number | null;
  eventCount: number;
  errorCount: number;
  toolInvocationCount: number;
  isSuccess: boolean;
  isFailed: boolean;
};

export function buildAgentTree(
  agents: SyncedAgentSessionAgent[],
  events: SyncedAgentSessionEvent[]
): AgentTreeNode[] {
  const eventsByAgent = new Map<string, SyncedAgentSessionEvent[]>();
  for (const event of events) {
    if (!event.agentExternalId) {
      continue;
    }
    const list = eventsByAgent.get(event.agentExternalId);
    if (list) {
      list.push(event);
    } else {
      eventsByAgent.set(event.agentExternalId, [event]);
    }
  }

  const nodeMap = new Map<string, AgentTreeNode>();
  for (const agent of agents) {
    const agentEvents = eventsByAgent.get(agent.externalAgentId) ?? [];
    const durationMs = computeDuration(agent.startedAt, agent.endedAt);

    nodeMap.set(agent.externalAgentId, {
      agent,
      children: [],
      depth: 0,
      durationMs,
      eventCount: agentEvents.length,
      errorCount: agentEvents.filter(isErrorEvent).length,
      toolInvocationCount: agentEvents.filter((e) => e.toolName).length,
      isSuccess: AGENT_SUCCESS_STATUS_PATTERN.test(agent.status),
      isFailed: AGENT_FAILED_STATUS_PATTERN.test(agent.status),
    });
  }

  const roots: AgentTreeNode[] = [];
  for (const agent of agents) {
    const node = nodeMap.get(agent.externalAgentId);
    if (!node) {
      continue;
    }
    const parentId = agent.parentExternalAgentId;
    if (parentId && nodeMap.has(parentId)) {
      const parent = nodeMap.get(parentId)!;
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  assignDepths(roots, 0);
  return roots;
}

export function buildSessionAgents(
  agents: SyncedAgentSessionAgent[],
  events: SyncedAgentSessionEvent[]
): SessionAgent[] {
  const roots = buildAgentTree(agents, events);

  function buildNode(node: AgentTreeNode): SessionAgent {
    const type: SessionAgent["type"] =
      node.depth === 0 && !node.agent.parentExternalAgentId
        ? "main"
        : "subagent";
    return {
      id: node.agent.externalAgentId,
      sessionId: "session",
      name: node.agent.name,
      componentSlug: resolveAgentComponentSlug(type, node.agent),
      type,
      subagentType: node.agent.subagentType,
      status: normalizeAgentStatus(node.agent.status),
      currentTool: node.agent.currentTool,
      startedAt:
        node.agent.startedAt ??
        node.agent.updatedAt ??
        node.agent.endedAt ??
        "",
      updatedAt: node.agent.updatedAt,
      endedAt: node.agent.endedAt,
      label: `${node.eventCount} events`,
      children: node.children.map(buildNode),
    };
  }

  return roots.map(buildNode);
}

export function flattenTree(roots: AgentTreeNode[]): AgentTreeNode[] {
  const result: AgentTreeNode[] = [];
  function walk(node: AgentTreeNode) {
    result.push(node);
    for (const child of node.children) {
      walk(child);
    }
  }
  for (const root of roots) {
    walk(root);
  }
  return result;
}

export function getStatusColor(status: string): string {
  const lower = status.toLowerCase();
  if (AGENT_SUCCESS_STATUS_PATTERN.test(status)) {
    return "bg-emerald-500";
  }
  if (AGENT_FAILED_STATUS_PATTERN.test(status)) {
    return "bg-red-500";
  }
  if (lower === "running" || lower === "active") {
    return "bg-blue-500";
  }
  if (lower === "awaiting_input" || lower === "awaiting_user") {
    return "bg-purple-500";
  }
  return "bg-gray-400";
}

export function getStatusBorderColor(status: string): string {
  const lower = status.toLowerCase();
  if (AGENT_SUCCESS_STATUS_PATTERN.test(status)) {
    return "border-emerald-500";
  }
  if (AGENT_FAILED_STATUS_PATTERN.test(status)) {
    return "border-red-500";
  }
  if (lower === "running" || lower === "active") {
    return "border-blue-500";
  }
  if (lower === "awaiting_input" || lower === "awaiting_user") {
    return "border-purple-500";
  }
  return "border-gray-400";
}

export function getUnattributedEvents(
  agents: SyncedAgentSessionAgent[],
  events: SyncedAgentSessionEvent[]
): SyncedAgentSessionEvent[] {
  const knownAgentIds = new Set(
    agents.map((agent) => agent.externalAgentId).filter(Boolean)
  );

  return events.filter(
    (event) =>
      !(event.agentExternalId && knownAgentIds.has(event.agentExternalId))
  );
}

export function isErrorEvent(event: SyncedAgentSessionEvent): boolean {
  return event.eventType.toLowerCase().includes("error");
}

function normalizeAgentStatus(status: string): AgentStatus {
  const normalized = status.toLowerCase();
  if (normalized.includes("error") || normalized.includes("fail")) {
    return "error";
  }
  if (
    normalized.includes("complete") ||
    normalized.includes("done") ||
    normalized.includes("success")
  ) {
    return "completed";
  }
  if (normalized.includes("wait") || normalized.includes("queued")) {
    return "waiting";
  }
  if (normalized.includes("idle")) {
    return "idle";
  }
  return "working";
}

function computeDuration(
  startedAt: string | null | undefined,
  endedAt: string | null | undefined
): number | null {
  if (!(startedAt && endedAt)) {
    return null;
  }
  const start = new Date(startedAt).getTime();
  const end = new Date(endedAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return null;
  }
  const duration = end - start;
  return Number.isFinite(duration) && duration >= 0 ? duration : null;
}

function assignDepths(nodes: AgentTreeNode[], depth: number) {
  for (const node of nodes) {
    node.depth = depth;
    assignDepths(node.children, depth + 1);
  }
}

function resolveAgentComponentSlug(
  type: SessionAgent["type"],
  agent: SyncedAgentSessionAgent
): string | null {
  if (type !== "subagent") {
    return null;
  }
  return routableComponentSlug(
    AgentComponentKind.Subagent,
    agent.subagentType,
    agent.name
  );
}
