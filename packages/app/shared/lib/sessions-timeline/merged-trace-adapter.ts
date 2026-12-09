import type { TurnActor } from "@repo/api/src/types/agent-session";
import type { MergedTraceItem } from "@repo/api/src/types/branch-trace";
import type { SessionTraceItem } from "@repo/app/shared/components/session-trace/trace-groups";
import { ActorTurnSide } from "@repo/app/shared/lib/actor-color-domain";
import { formatTraceCostForDisplay } from "@repo/lib/sessions/trace-cost-format";
import {
  buildActorColorDomain,
  type TimelineActorColorDomain,
} from "./timeline-actor-domain";

export function deriveActorsFromMergedTrace(
  items: readonly MergedTraceItem[]
): (string | null)[] {
  const out: (string | null)[] = [];
  for (const item of items) {
    if (item.type === "sessionstart") {
      out.push(item.actor.name);
    } else if (item.type === "prompt" || item.type === "say") {
      out.push(item.actorName);
    }
  }
  return out;
}

export function mergedTraceToSessionTraceItems(
  items: readonly MergedTraceItem[],
  domain?: TimelineActorColorDomain
): SessionTraceItem[] {
  const colorDomain =
    domain ?? buildActorColorDomain(deriveActorsFromMergedTrace(items));
  const nameBySession = new Map<string, string | null>();
  const harnessBySession = new Map<string, string | null>();
  for (const item of items) {
    if (item.type === "sessionstart") {
      nameBySession.set(item.sessionId, item.actor.name);
      harnessBySession.set(item.sessionId, item.actor.harness);
    }
  }

  const actorFor = (
    sessionId: string,
    name: string | null,
    isHuman: boolean
  ): TurnActor => {
    const resolved = name ?? nameBySession.get(sessionId) ?? null;
    return {
      name: resolved,
      sessionId,
      human: isHuman ? resolved : null,
      color: colorDomain.colorForTurn(
        resolved,
        isHuman ? ActorTurnSide.Human : ActorTurnSide.Agent
      ),
      harness: harnessBySession.get(sessionId) ?? null,
    };
  };

  return items.map((item, row): SessionTraceItem => {
    switch (item.type) {
      case "sessionstart":
        return {
          type: "sessionstart",
          t: item.t,
          actor: actorFor(item.sessionId, item.actor.name, false),
        };
      case "idle":
        return { type: "idle", gap: item.gapMs };
      case "prompt":
        return {
          type: "prompt",
          _row: row,
          t: item.t,
          tMs: item.tMs,
          cum: item.cumCostUsd ?? 0,
          actor: actorFor(item.sessionId, item.actorName, true),
          text: item.text,
        };
      case "say":
        return {
          type: "say",
          _row: row,
          t: item.t,
          tMs: item.tMs,
          cum: item.cumCostUsd ?? 0,
          actor: actorFor(item.sessionId, item.actorName, false),
          text: item.text,
        };
      case "tools":
        return {
          type: "tools",
          _row: row,
          t: item.t,
          tMs: item.tMs,
          endMs: item.endMs,
          cum: 0,
          actor: actorFor(item.sessionId, null, false),
          summary: item.summary,
          items: item.items ? [...item.items] : [],
          hasFail: item.hasFail,
          failN: item.failN,
          cats: {},
        };
      case "subagent":
        return {
          type: "subagent",
          _row: row,
          t: item.t,
          tMs: item.tMs,
          cum: item.cumCostUsd ?? item.costUsd ?? 0,
          actor: actorFor(item.sessionId, null, false),
          sub: item.sub,
          subagentType: null,
          status: "",
          model: item.model,
          duration: null,
          tokens: null,
          cost: formatTraceCostForDisplay(item.costDeltaUsd ?? item.costUsd),
          body: [],
        };
      case "event": {
        const tMs = Date.parse(item.t);
        return {
          type: "event",
          _row: row,
          t: item.t,
          tMs: Number.isNaN(tMs) ? 0 : tMs,
          dot: item.dot,
          text: item.text,
          tag: item.tag,
        };
      }
      default:
        return { type: "end", text: item.text };
    }
  });
}
