import { numberFromOtlpValue } from "@repo/shared-platform/otlp/decode-utilities";
import {
  ClaudeCodeOtelAttributeKey,
  eventTimeMsFrom,
  isoFromEpochMs,
  isoFromUnixNano,
  nonNegativeMeasurement,
  readBoolean,
  readOptionalCount,
  readString,
  withoutUndefinedValues,
} from "./claude-code-otel-attributes.js";
import { eventCorrelationFrom } from "./claude-code-otel-event-correlation.js";
import {
  ClaudeCodeActivityType,
  type ClaudeCodeOtelSideTableSignal,
  ClaudeCodeOtelSignalType,
} from "./claude-code-otel-signal-contract.js";

export function linesOfCodeSignalFrom(
  attributes: Record<string, unknown>,
  dataPoint: Record<string, unknown>
): ClaudeCodeOtelSideTableSignal | null {
  const sessionId = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.SessionId
  );
  const model = readString(attributes, ClaudeCodeOtelAttributeKey.Model);
  const changeType = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.MeasurementType
  );
  const observedAt = isoFromUnixNano(dataPoint.timeUnixNano);
  const lineCount = counterValueOf(dataPoint);
  if (!(sessionId && model && changeType && observedAt)) {
    return null;
  }
  if (lineCount === null) {
    return null;
  }
  return {
    type: ClaudeCodeOtelSignalType.LinesOfCode,
    sessionId,
    model,
    observedAt,
    changeType,
    lineCount,
  };
}

export function sessionStartSignalFrom(
  attributes: Record<string, unknown>,
  dataPoint: Record<string, unknown>
): ClaudeCodeOtelSideTableSignal | null {
  const sessionId = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.SessionId
  );
  const startType = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.StartType
  );
  const observedAt = isoFromUnixNano(dataPoint.timeUnixNano);
  const sessionCount = counterValueOf(dataPoint);
  if (!(sessionId && startType && observedAt)) {
    return null;
  }
  if (sessionCount === null) {
    return null;
  }
  return {
    type: ClaudeCodeOtelSignalType.SessionStart,
    sessionId,
    observedAt,
    startType,
    sessionCount,
  };
}

export function toolResultSignalFrom(
  attributes: Record<string, unknown>,
  record: Record<string, unknown>
): ClaudeCodeOtelSideTableSignal | null {
  const sessionId = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.SessionId
  );
  const toolName = readString(attributes, ClaudeCodeOtelAttributeKey.ToolName);
  const observedAt = isoFromEpochMs(eventTimeMsFrom(attributes, record));
  if (!(sessionId && toolName && observedAt)) {
    return null;
  }
  const success = readBoolean(attributes, ClaudeCodeOtelAttributeKey.Success);
  const toolInputSizeBytes = readOptionalCount(
    attributes,
    ClaudeCodeOtelAttributeKey.ToolInputSizeBytes
  );
  const toolResultSizeBytes = readOptionalCount(
    attributes,
    ClaudeCodeOtelAttributeKey.ToolResultSizeBytes
  );
  if (
    success === null ||
    toolInputSizeBytes === null ||
    toolResultSizeBytes === null
  ) {
    return null;
  }
  return withoutUndefinedValues({
    type: ClaudeCodeOtelSignalType.ToolResult,
    sessionId,
    toolName,
    observedAt,
    toolUseId: readString(attributes, ClaudeCodeOtelAttributeKey.ToolUseId),
    success,
    errorType: readString(attributes, ClaudeCodeOtelAttributeKey.ErrorType),
    toolInputSizeBytes,
    toolResultSizeBytes,
    mcpServerScope: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.McpServerScope
    ),
    ...eventCorrelationFrom(attributes),
  });
}

export function activeTimeSignalFrom(
  attributes: Record<string, unknown>,
  dataPoint: Record<string, unknown>
): ClaudeCodeOtelSideTableSignal | null {
  const sessionId = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.SessionId
  );
  const activityType = readActivityType(attributes);
  const observedAt = isoFromUnixNano(dataPoint.timeUnixNano);
  const seconds = durationValueOf(dataPoint);
  if (!(sessionId && activityType && observedAt)) {
    return null;
  }
  if (seconds === null) {
    return null;
  }
  return {
    type: ClaudeCodeOtelSignalType.ActiveTime,
    sessionId,
    observedAt,
    activityType,
    seconds,
  };
}

function durationValueOf(dataPoint: Record<string, unknown>): number | null {
  const value = nonNegativeMeasurement(
    numberFromOtlpValue(dataPoint.asDouble) ??
      numberFromOtlpValue(dataPoint.asInt)
  );
  if (value === undefined || value > Number.MAX_SAFE_INTEGER) {
    return null;
  }
  return value;
}

function readActivityType(
  attributes: Record<string, unknown>
): ClaudeCodeActivityType | undefined {
  const value = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.MeasurementType
  );
  if (
    value === ClaudeCodeActivityType.User ||
    value === ClaudeCodeActivityType.Cli
  ) {
    return value;
  }
  return undefined;
}

function counterValueOf(dataPoint: Record<string, unknown>): number | null {
  const value = nonNegativeMeasurement(
    numberFromOtlpValue(dataPoint.asInt) ??
      numberFromOtlpValue(dataPoint.asDouble)
  );
  if (value === undefined || !Number.isSafeInteger(value)) {
    return null;
  }
  return value;
}
