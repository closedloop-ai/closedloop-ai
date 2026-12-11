import { joinKeyParts } from "./claude-code-otel-key-encoding.js";

export const ClaudeCodeAttributionAttributeKey = {
  AgentName: "agent.name",
  SkillName: "skill.name",
  PluginName: "plugin.name",
  MarketplaceName: "marketplace.name",
  McpServerName: "mcp_server.name",
  McpToolName: "mcp_tool.name",
  QuerySource: "query_source",
  Speed: "speed",
  Effort: "effort",
} as const;
export type ClaudeCodeAttributionAttributeKey =
  (typeof ClaudeCodeAttributionAttributeKey)[keyof typeof ClaudeCodeAttributionAttributeKey];

export const ClaudeCodeAttributionSource = {
  HarnessOtel: "harness_otel",
  None: "none",
} as const;
export type ClaudeCodeAttributionSource =
  (typeof ClaudeCodeAttributionSource)[keyof typeof ClaudeCodeAttributionSource];

export type ClaudeCodeComponentAttribution = {
  agentName?: string;
  skillName?: string;
  pluginName?: string;
  marketplaceName?: string;
  mcpServerName?: string;
  mcpToolName?: string;
  querySource?: string;
  speed?: string;
  effort?: string;
};

const ATTRIBUTION_KEY_FIELDS = [
  "agentName",
  "skillName",
  "pluginName",
  "marketplaceName",
  "mcpServerName",
  "mcpToolName",
  "querySource",
] as const satisfies readonly (keyof ClaudeCodeComponentAttribution)[];

const NON_IDENTITY_ATTRIBUTION_FIELDS = [
  "speed",
  "effort",
] as const satisfies readonly (keyof ClaudeCodeComponentAttribution)[];

export function attributionKeyOf(
  attribution: ClaudeCodeComponentAttribution
): string {
  if (!hasComponentAttribution(attribution)) {
    return "";
  }
  return joinKeyParts(
    ATTRIBUTION_KEY_FIELDS.map((field) => attribution[field])
  );
}

export function agreedAttributionDimensions(
  first: ClaudeCodeComponentAttribution,
  second: ClaudeCodeComponentAttribution
): ClaudeCodeComponentAttribution {
  const agreed: ClaudeCodeComponentAttribution = {};
  for (const field of NON_IDENTITY_ATTRIBUTION_FIELDS) {
    agreed[field] = first[field] === second[field] ? first[field] : undefined;
  }
  return agreed;
}

function hasComponentAttribution(
  attribution: ClaudeCodeComponentAttribution
): boolean {
  return ATTRIBUTION_KEY_FIELDS.some(
    (field) => attribution[field] !== undefined
  );
}

export function attributionSourceOf(
  attribution: ClaudeCodeComponentAttribution
): ClaudeCodeAttributionSource {
  return hasComponentAttribution(attribution)
    ? ClaudeCodeAttributionSource.HarnessOtel
    : ClaudeCodeAttributionSource.None;
}
