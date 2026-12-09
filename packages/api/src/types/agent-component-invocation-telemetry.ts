import {
  AgentComponentInvocationUsageMeasurement,
  isAgentComponentInvocationKindIn,
  SUCCESS_BEARING_INVOCATION_KINDS,
  USAGE_BEARING_INVOCATION_KINDS,
} from "./agent-component-invocation.ts";

export type AgentComponentInvocationTelemetryReadFields = {
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  estimatedCost?: number;
  footprintTokens?: number;
  usageMeasurement?: AgentComponentInvocationUsageMeasurement;
  succeeded?: boolean;
};

export const AGENT_COMPONENT_INVOCATION_TELEMETRY_READ_KEYS = [
  "model",
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
  "estimatedCost",
  "footprintTokens",
  "usageMeasurement",
  "succeeded",
] as const satisfies readonly (keyof AgentComponentInvocationTelemetryReadFields)[];

const LABELLED_TELEMETRY_KEYS = [
  "model",
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
  "estimatedCost",
] as const satisfies readonly (keyof AgentComponentInvocationTelemetryReadFields)[];

export type AgentComponentInvocationTelemetrySource = {
  kind?: string | null;
  model?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
  estimatedCost?: number | null;
  footprintTokens?: number | null;
  usageMeasurement?: string | null;
  succeeded?: boolean | null;
};

export function agentComponentInvocationTelemetryFields(
  source: AgentComponentInvocationTelemetrySource
): AgentComponentInvocationTelemetryReadFields {
  const usageBearing = isAgentComponentInvocationKindIn(
    USAGE_BEARING_INVOCATION_KINDS,
    source.kind
  );
  const successBearing = isAgentComponentInvocationKindIn(
    SUCCESS_BEARING_INVOCATION_KINDS,
    source.kind
  );
  const usageMeasurement = knownUsageMeasurement(source.usageMeasurement);
  const labelled: AgentComponentInvocationTelemetryReadFields = {
    ...(typeof source.model === "string" && source.model.length > 0
      ? { model: source.model }
      : {}),
    ...telemetryCount("inputTokens", source.inputTokens),
    ...telemetryCount("outputTokens", source.outputTokens),
    ...telemetryCount("cacheReadTokens", source.cacheReadTokens),
    ...telemetryCount("cacheWriteTokens", source.cacheWriteTokens),
    ...telemetryCost(source.estimatedCost),
  };
  const publishLabelled =
    usageBearing &&
    hasAnyTelemetryKey(labelled) &&
    (source.usageMeasurement === undefined ||
      source.usageMeasurement === null ||
      usageMeasurement !== undefined);
  return {
    ...(publishLabelled ? labelled : {}),
    ...(publishLabelled && usageMeasurement !== undefined
      ? { usageMeasurement }
      : {}),
    ...telemetryCount("footprintTokens", source.footprintTokens),
    ...(successBearing && typeof source.succeeded === "boolean"
      ? { succeeded: source.succeeded }
      : {}),
  };
}

function hasAnyTelemetryKey(
  fields: AgentComponentInvocationTelemetryReadFields
): boolean {
  return LABELLED_TELEMETRY_KEYS.some((key) => fields[key] !== undefined);
}

function telemetryCount(
  key:
    | "inputTokens"
    | "outputTokens"
    | "cacheReadTokens"
    | "cacheWriteTokens"
    | "footprintTokens",
  value: number | null | undefined
): AgentComponentInvocationTelemetryReadFields {
  if (
    value === null ||
    value === undefined ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    return {};
  }
  return { [key]: value };
}

function telemetryCost(
  value: number | null | undefined
): AgentComponentInvocationTelemetryReadFields {
  if (
    value === null ||
    value === undefined ||
    !Number.isFinite(value) ||
    value < 0
  ) {
    return {};
  }
  return { estimatedCost: value };
}

function knownUsageMeasurement(
  value: string | null | undefined
): AgentComponentInvocationUsageMeasurement | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  return Object.values(AgentComponentInvocationUsageMeasurement).find(
    (measurement) => measurement === value
  );
}
