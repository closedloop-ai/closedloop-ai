export const CLAUDE_DELEGATION_TOOLS: ReadonlySet<string> = new Set([
  "Agent",
  "Task",
]);

export const GROK_SPAWN_SUBAGENT_TOOL = "spawn_subagent";

export const DELEGATION_TOOL_NAMES: ReadonlySet<string> = new Set([
  ...CLAUDE_DELEGATION_TOOLS,
  GROK_SPAWN_SUBAGENT_TOOL,
]);
