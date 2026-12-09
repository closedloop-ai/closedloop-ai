import type { NormalizedSession, NormalizedToolUse } from "./types";

export type IndexedToolUse = {
  tu: NormalizedToolUse;
  toolIndex: number;
  agentId: string | null;
};

export function collectSessionToolUses(
  session: NormalizedSession
): IndexedToolUse[] {
  const indexed: IndexedToolUse[] = session.toolUses.map((tu, toolIndex) => ({
    tu,
    toolIndex,
    agentId: tu.subagentId ?? null,
  }));
  const parentToolUseIds = new Set(
    session.toolUses
      .map((tu) => tu.id)
      .filter((id): id is string => typeof id === "string")
  );
  let nextIndex = session.toolUses.length;
  for (const subagent of session.subagents ?? []) {
    for (const tu of subagent.toolUses ?? []) {
      if (tu.id && parentToolUseIds.has(tu.id)) {
        continue;
      }
      indexed.push({
        tu,
        toolIndex: nextIndex,
        agentId: tu.subagentId ?? subagent.id,
      });
      nextIndex++;
    }
  }
  return indexed;
}
