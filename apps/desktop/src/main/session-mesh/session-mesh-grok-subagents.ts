import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import type { SessionMeshHookEvent } from "./session-mesh-hook-contract.js";
import { sessionIdFrom } from "./session-mesh-hook-event-fields.js";

const MAX_TRACKED_SUBAGENTS = 500;

export class SessionMeshGrokSubagents {
  private readonly parents = new Map<string, string>();

  normalize(
    event: SessionMeshHookEvent,
    registered: ReadonlyMap<
      string,
      { presence: { lineage: { sessionId?: string } } }
    >
  ): SessionMeshHookEvent | null {
    if (event.harness !== SessionMeshHarness.Grok) {
      return event;
    }
    const { data } = event;
    if (event.hookType === "SubagentStart") {
      const parent = sessionIdFrom(event);
      const child = typeof data.subagentId === "string" ? data.subagentId : "";
      if (!(parent && child)) {
        return null;
      }
      this.remember(child, parent);
      return { ...event, data: { ...data, agent_id: child } };
    }
    if (typeof data.subagentType !== "string") {
      return event;
    }
    const child = sessionIdFrom(event);
    const parent =
      this.parents.get(child) ??
      registered.get(`${SessionMeshHarness.Grok}:${child}`)?.presence.lineage
        .sessionId;
    if (!(child && parent) || event.hookType === "SessionEnd") {
      return null;
    }
    if (event.hookType === "SubagentStop") {
      this.parents.delete(child);
    }
    return {
      ...event,
      data: { ...data, session_id: parent, agent_id: child },
    };
  }

  clear(): void {
    this.parents.clear();
  }

  private remember(child: string, parent: string): void {
    this.parents.delete(child);
    if (this.parents.size >= MAX_TRACKED_SUBAGENTS) {
      this.parents.delete(this.parents.keys().next().value ?? "");
    }
    this.parents.set(child, parent);
  }
}
