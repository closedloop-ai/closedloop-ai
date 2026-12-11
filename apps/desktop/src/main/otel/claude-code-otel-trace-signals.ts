import { decodeOtlpBytesToHex } from "@repo/shared-platform/otlp/decode-utilities";
import {
  ClaudeCodeOtelAttributeKey,
  isoFromUnixNano,
  readBoolean,
  readHttpStatusCode,
  readOptionalCount,
  readOptionalString,
  readString,
  readStringList,
  readTokenCount,
  withoutUndefinedValues,
} from "./claude-code-otel-attributes.js";
import { ClaudeCodeAttributionAttributeKey } from "./claude-code-otel-attribution.js";
import {
  type ClaudeCodeOtelSideTableSignal,
  ClaudeCodeOtelSignalType,
} from "./claude-code-otel-signal-contract.js";

export const ClaudeCodeOtelSpanName = {
  LlmRequest: "claude_code.llm_request",
} as const;
export type ClaudeCodeOtelSpanName =
  (typeof ClaudeCodeOtelSpanName)[keyof typeof ClaudeCodeOtelSpanName];

export function isRecognizedSpanName(value: unknown): boolean {
  return value === ClaudeCodeOtelSpanName.LlmRequest;
}

export function spanSignalFor(
  span: Record<string, unknown>,
  attributes: Record<string, unknown>
): ClaudeCodeOtelSideTableSignal | null {
  const sessionId = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.SessionId
  );
  const traceId = decodeOtlpBytesToHex(span.traceId, { bytes: "buffer" });
  const spanId = decodeOtlpBytesToHex(span.spanId, { bytes: "buffer" });
  const startedAt = isoFromUnixNano(span.startTimeUnixNano);
  if (!(sessionId && traceId && spanId && startedAt)) {
    return null;
  }
  const strings = spanStringsOf(attributes);
  const measurements = spanMeasurementsOf(attributes);
  const tokens = spanTokenCountsOf(attributes);
  if (strings === null || measurements === null || tokens === null) {
    return null;
  }
  return withoutUndefinedValues({
    type: ClaudeCodeOtelSignalType.LlmRequest,
    sessionId,
    traceId,
    spanId,
    parentSpanId: spanIdOrUndefined(span.parentSpanId),
    startedAt,
    ...strings,
    ...measurements,
    ...tokens,
  });
}

type SpanMeasurements = {
  durationMs?: number;
  ttftMs?: number;
  attempt?: number;
  statusCode?: number;
  success?: boolean;
  responseHasToolCall?: boolean;
  finishReasons?: string;
};

type SpanTokenCounts = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
};

function spanMeasurementsOf(
  attributes: Record<string, unknown>
): SpanMeasurements | null {
  const durationMs = readOptionalCount(
    attributes,
    ClaudeCodeOtelAttributeKey.DurationMs
  );
  const ttftMs = readOptionalCount(
    attributes,
    ClaudeCodeOtelAttributeKey.TtftMs
  );
  const attempt = readOptionalCount(
    attributes,
    ClaudeCodeOtelAttributeKey.Attempt
  );
  const statusCode = readHttpStatusCode(
    attributes,
    ClaudeCodeOtelAttributeKey.StatusCode
  );
  const success = readBoolean(attributes, ClaudeCodeOtelAttributeKey.Success);
  const responseHasToolCall = readBoolean(
    attributes,
    ClaudeCodeOtelAttributeKey.ResponseHasToolCall
  );
  const finishReasons = readStringList(
    attributes,
    ClaudeCodeOtelAttributeKey.FinishReasons
  );
  if (
    durationMs === null ||
    ttftMs === null ||
    attempt === null ||
    statusCode === null ||
    success === null ||
    responseHasToolCall === null ||
    finishReasons === null
  ) {
    return null;
  }
  return withoutUndefinedValues({
    durationMs,
    ttftMs,
    attempt,
    statusCode,
    success,
    responseHasToolCall,
    finishReasons,
  });
}

function spanTokenCountsOf(
  attributes: Record<string, unknown>
): SpanTokenCounts | null {
  const inputTokens = readTokenCount(
    attributes,
    ClaudeCodeOtelAttributeKey.InputTokens
  );
  const outputTokens = readTokenCount(
    attributes,
    ClaudeCodeOtelAttributeKey.OutputTokens
  );
  const cacheReadTokens = readTokenCount(
    attributes,
    ClaudeCodeOtelAttributeKey.CacheReadTokens
  );
  const cacheCreationTokens = readTokenCount(
    attributes,
    ClaudeCodeOtelAttributeKey.CacheCreationTokens
  );
  if (
    inputTokens === null ||
    outputTokens === null ||
    cacheReadTokens === null ||
    cacheCreationTokens === null
  ) {
    return null;
  }
  return { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens };
}

function spanIdOrUndefined(value: unknown): string | undefined {
  const hex = decodeOtlpBytesToHex(value, { bytes: "buffer" });
  return hex === "" ? undefined : hex;
}

type SpanStrings = {
  model?: string;
  querySource?: string;
  speed?: string;
  requestContext?: string;
  stopReason?: string;
  requestId?: string;
  clientRequestId?: string;
  responseId?: string;
  agentId?: string;
  parentAgentId?: string;
  workflowRunId?: string;
  workflowName?: string;
};

function spanStringsOf(
  attributes: Record<string, unknown>
): SpanStrings | null {
  const model = readOptionalString(
    attributes,
    ClaudeCodeOtelAttributeKey.Model
  );
  const requestModel = readOptionalString(
    attributes,
    ClaudeCodeOtelAttributeKey.RequestModel
  );
  const querySource = readOptionalString(
    attributes,
    ClaudeCodeAttributionAttributeKey.QuerySource
  );
  const speed = readOptionalString(
    attributes,
    ClaudeCodeAttributionAttributeKey.Speed
  );
  const requestContext = readOptionalString(
    attributes,
    ClaudeCodeOtelAttributeKey.RequestContext
  );
  const stopReason = readOptionalString(
    attributes,
    ClaudeCodeOtelAttributeKey.StopReason
  );
  const requestId = readOptionalString(
    attributes,
    ClaudeCodeOtelAttributeKey.RequestId
  );
  const clientRequestId = readOptionalString(
    attributes,
    ClaudeCodeOtelAttributeKey.ClientRequestId
  );
  const responseId = readOptionalString(
    attributes,
    ClaudeCodeOtelAttributeKey.ResponseId
  );
  const agentId = readOptionalString(
    attributes,
    ClaudeCodeOtelAttributeKey.AgentId
  );
  const parentAgentId = readOptionalString(
    attributes,
    ClaudeCodeOtelAttributeKey.ParentAgentId
  );
  const workflowRunId = readOptionalString(
    attributes,
    ClaudeCodeOtelAttributeKey.WorkflowRunId
  );
  const workflowName = readOptionalString(
    attributes,
    ClaudeCodeOtelAttributeKey.WorkflowName
  );
  if (
    model === null ||
    requestModel === null ||
    querySource === null ||
    speed === null ||
    requestContext === null ||
    stopReason === null ||
    requestId === null ||
    clientRequestId === null ||
    responseId === null ||
    agentId === null ||
    parentAgentId === null ||
    workflowRunId === null ||
    workflowName === null
  ) {
    return null;
  }
  return withoutUndefinedValues({
    model: model ?? requestModel,
    querySource,
    speed,
    requestContext,
    stopReason,
    requestId,
    clientRequestId,
    responseId,
    agentId,
    parentAgentId,
    workflowRunId,
    workflowName,
  });
}
