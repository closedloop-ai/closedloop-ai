import {
  AGENT_COMPONENT_INVOCATION_MAX_TOKENS,
  AgentComponentInvocationKind,
  AgentComponentInvocationUsageMeasurement,
} from "./agent-component-invocation.ts";

export const AgentComponentFootprintSource = {
  ResultPayload: "result_payload",
  DefinitionBody: "definition_body",
  HookStdout: "hook_stdout",
  ReturnedText: "returned_text",
} as const;
export type AgentComponentFootprintSource =
  (typeof AgentComponentFootprintSource)[keyof typeof AgentComponentFootprintSource];

export const AGENT_COMPONENT_FOOTPRINT_SOURCE: Record<
  AgentComponentInvocationKind,
  AgentComponentFootprintSource
> = {
  [AgentComponentInvocationKind.Tool]:
    AgentComponentFootprintSource.ResultPayload,
  [AgentComponentInvocationKind.Mcp]:
    AgentComponentFootprintSource.ResultPayload,
  [AgentComponentInvocationKind.Orchestration]:
    AgentComponentFootprintSource.ResultPayload,
  [AgentComponentInvocationKind.Command]:
    AgentComponentFootprintSource.DefinitionBody,
  [AgentComponentInvocationKind.Skill]:
    AgentComponentFootprintSource.DefinitionBody,
  [AgentComponentInvocationKind.Hook]: AgentComponentFootprintSource.HookStdout,
  [AgentComponentInvocationKind.Subagent]:
    AgentComponentFootprintSource.ReturnedText,
};

const ASCII_CHARS_PER_TOKEN = 4;

export type AgentComponentFootprint = {
  readonly footprintTokens: number;
  readonly usageMeasurement: AgentComponentInvocationUsageMeasurement;
};

export function estimateAgentComponentFootprintTokens(text: string): number {
  let asciiChars = 0;
  let nonAsciiChars = 0;
  for (const char of text) {
    if ((char.codePointAt(0) ?? 0) < 128) {
      asciiChars += 1;
    } else {
      nonAsciiChars += 1;
    }
  }
  return Math.ceil(asciiChars / ASCII_CHARS_PER_TOKEN) + nonAsciiChars;
}

export function isValidAgentComponentFootprintTokens(value: number): boolean {
  return (
    Number.isInteger(value) &&
    value >= 0 &&
    value <= AGENT_COMPONENT_INVOCATION_MAX_TOKENS
  );
}

export function resolveAgentComponentFootprint(input: {
  text: string | null | undefined;
}): AgentComponentFootprint | undefined {
  if (input.text === null || input.text === undefined) {
    return undefined;
  }
  const footprintTokens = estimateAgentComponentFootprintTokens(input.text);
  if (!isValidAgentComponentFootprintTokens(footprintTokens)) {
    return undefined;
  }
  return {
    footprintTokens,
    usageMeasurement: AgentComponentInvocationUsageMeasurement.Estimated,
  };
}

export function agentComponentFootprintFromTokenCount(
  value: number | null | undefined
): AgentComponentFootprint | undefined {
  if (
    value === null ||
    value === undefined ||
    !isValidAgentComponentFootprintTokens(value)
  ) {
    return undefined;
  }
  return {
    footprintTokens: value,
    usageMeasurement: AgentComponentInvocationUsageMeasurement.Estimated,
  };
}
