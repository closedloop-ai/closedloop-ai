import {
  ClaudeCodeOtelAttributeKey,
  eventTimeMsFrom,
  isoFromEpochMs,
  readBoolean,
  readHttpStatusCode,
  readNonNegativeInteger,
  readNonNegativeNumber,
  readOptionalCount,
  readString,
  readTokenCount,
  withoutUndefinedValues,
} from "./claude-code-otel-attributes.js";
import { toolResultSignalFrom } from "./claude-code-otel-counter-signals.js";
import { eventCorrelationFrom } from "./claude-code-otel-event-correlation.js";
import {
  authEventSignalFrom,
  mcpServerConnectionSignalFrom,
  pluginEventSignalFrom,
} from "./claude-code-otel-lifecycle-signals.js";
import {
  ClaudeCodeErrorKind,
  type ClaudeCodeOtelSideTableSignal,
  ClaudeCodeOtelSignalType,
  ClaudeCodePermissionDecision,
  ClaudeCodePermissionSource,
  ClaudeCodePluginLifecycle,
} from "./claude-code-otel-signal-contract.js";

export const ClaudeCodeOtelEventName = {
  ApiRequest: "api_request",
  ToolDecision: "tool_decision",
  ApiError: "api_error",
  ApiRefusal: "api_refusal",
  InternalError: "internal_error",
  PermissionModeChanged: "permission_mode_changed",
  McpServerConnection: "mcp_server_connection",
  Auth: "auth",
  PluginInstalled: "plugin_installed",
  PluginLoaded: "plugin_loaded",
  ToolResult: "tool_result",
} as const;
export type ClaudeCodeOtelEventName =
  (typeof ClaudeCodeOtelEventName)[keyof typeof ClaudeCodeOtelEventName];

export const ClaudeCodeToolDecision = {
  Accept: "accept",
  Reject: "reject",
} as const;
export type ClaudeCodeToolDecision =
  (typeof ClaudeCodeToolDecision)[keyof typeof ClaudeCodeToolDecision];

const TOOL_DECISION_TO_PERMISSION_DECISION: Record<
  ClaudeCodeToolDecision,
  ClaudeCodePermissionDecision
> = {
  [ClaudeCodeToolDecision.Accept]: ClaudeCodePermissionDecision.Allow,
  [ClaudeCodeToolDecision.Reject]: ClaudeCodePermissionDecision.Deny,
};

const PERMISSION_SOURCES = new Set<string>(
  Object.values(ClaudeCodePermissionSource)
);

const EVENT_NAME_TO_ERROR_KIND = new Map<string, ClaudeCodeErrorKind>([
  [ClaudeCodeOtelEventName.ApiError, ClaudeCodeErrorKind.ApiError],
  [ClaudeCodeOtelEventName.ApiRefusal, ClaudeCodeErrorKind.ApiRefusal],
  [ClaudeCodeOtelEventName.InternalError, ClaudeCodeErrorKind.InternalError],
]);

const EVENT_NAME_TO_PLUGIN_LIFECYCLE = new Map<
  string,
  ClaudeCodePluginLifecycle
>([
  [
    ClaudeCodeOtelEventName.PluginInstalled,
    ClaudeCodePluginLifecycle.Installed,
  ],
  [ClaudeCodeOtelEventName.PluginLoaded, ClaudeCodePluginLifecycle.Loaded],
]);

const RECOGNIZED_EVENT_NAMES = new Set<string>(
  Object.values(ClaudeCodeOtelEventName)
);

export function isRecognizedEventName(value: string | undefined): boolean {
  return value !== undefined && RECOGNIZED_EVENT_NAMES.has(value);
}

export function logSignalFor(
  eventName: string | undefined,
  attributes: Record<string, unknown>,
  record: Record<string, unknown>
): ClaudeCodeOtelSideTableSignal | null {
  if (eventName === ClaudeCodeOtelEventName.ApiRequest) {
    return apiRequestSignalFrom(attributes, record);
  }
  if (eventName === ClaudeCodeOtelEventName.ToolDecision) {
    return toolDecisionSignalFrom(attributes, record);
  }
  if (eventName === ClaudeCodeOtelEventName.PermissionModeChanged) {
    return permissionModeChangeSignalFrom(attributes, record);
  }
  if (eventName === ClaudeCodeOtelEventName.McpServerConnection) {
    return mcpServerConnectionSignalFrom(attributes, record);
  }
  if (eventName === ClaudeCodeOtelEventName.Auth) {
    return authEventSignalFrom(attributes, record);
  }
  if (eventName === ClaudeCodeOtelEventName.ToolResult) {
    return toolResultSignalFrom(attributes, record);
  }
  if (eventName === undefined) {
    return null;
  }
  const lifecycle = EVENT_NAME_TO_PLUGIN_LIFECYCLE.get(eventName);
  if (lifecycle !== undefined) {
    return pluginEventSignalFrom(lifecycle, attributes, record);
  }
  const errorKind = EVENT_NAME_TO_ERROR_KIND.get(eventName);
  if (errorKind !== undefined) {
    return errorEventSignalFrom(errorKind, attributes, record);
  }
  return null;
}

function apiRequestSignalFrom(
  attributes: Record<string, unknown>,
  record: Record<string, unknown>
): ClaudeCodeOtelSideTableSignal | null {
  const sessionId = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.SessionId
  );
  const model = readString(attributes, ClaudeCodeOtelAttributeKey.Model);
  const observedAtMs = eventTimeMsFrom(attributes, record);
  const durationMs = readNonNegativeInteger(
    attributes,
    ClaudeCodeOtelAttributeKey.DurationMs
  );
  const costUsd = readNonNegativeNumber(
    attributes,
    ClaudeCodeOtelAttributeKey.CostUsd
  );
  if (
    !(sessionId && model) ||
    observedAtMs === undefined ||
    durationMs === undefined ||
    costUsd === undefined
  ) {
    return null;
  }
  const startedAt = isoFromEpochMs(observedAtMs - durationMs);
  if (!startedAt) {
    return null;
  }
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
  const costUsdMicros = readOptionalCount(
    attributes,
    ClaudeCodeOtelAttributeKey.CostUsdMicros
  );
  if (
    inputTokens === null ||
    outputTokens === null ||
    cacheReadTokens === null ||
    cacheCreationTokens === null ||
    costUsdMicros === null
  ) {
    return null;
  }
  return withoutUndefinedValues({
    type: ClaudeCodeOtelSignalType.ApiRequest,
    sessionId,
    model,
    startedAt,
    durationMs,
    costUsd,
    costUsdMicros,
    requestId: readString(attributes, ClaudeCodeOtelAttributeKey.RequestId),
    clientRequestId: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.ClientRequestId
    ),
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheCreationTokens,
    ...eventCorrelationFrom(attributes),
  });
}

function toolDecisionSignalFrom(
  attributes: Record<string, unknown>,
  record: Record<string, unknown>
): ClaudeCodeOtelSideTableSignal | null {
  const sessionId = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.SessionId
  );
  const toolName = readString(attributes, ClaudeCodeOtelAttributeKey.ToolName);
  const observedAt = isoFromEpochMs(eventTimeMsFrom(attributes, record));
  const decision = readToolDecision(attributes);
  const source = readPermissionSource(attributes);
  if (!(sessionId && toolName && observedAt && decision && source)) {
    return null;
  }
  return withoutUndefinedValues({
    type: ClaudeCodeOtelSignalType.PermissionDecision,
    sessionId,
    toolName,
    observedAt,
    decision: TOOL_DECISION_TO_PERMISSION_DECISION[decision],
    source,
    toolUseId: readString(attributes, ClaudeCodeOtelAttributeKey.ToolUseId),
    ...eventCorrelationFrom(attributes),
  });
}

function permissionModeChangeSignalFrom(
  attributes: Record<string, unknown>,
  record: Record<string, unknown>
): ClaudeCodeOtelSideTableSignal | null {
  const sessionId = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.SessionId
  );
  const observedAt = isoFromEpochMs(eventTimeMsFrom(attributes, record));
  const fromMode = readString(attributes, ClaudeCodeOtelAttributeKey.FromMode);
  const toMode = readString(attributes, ClaudeCodeOtelAttributeKey.ToMode);
  if (!(sessionId && observedAt && fromMode && toMode)) {
    return null;
  }
  return withoutUndefinedValues({
    type: ClaudeCodeOtelSignalType.PermissionModeChange,
    sessionId,
    observedAt,
    fromMode,
    toMode,
    trigger: readString(attributes, ClaudeCodeOtelAttributeKey.Trigger),
    ...eventCorrelationFrom(attributes),
  });
}

function errorEventSignalFrom(
  errorKind: ClaudeCodeErrorKind,
  attributes: Record<string, unknown>,
  record: Record<string, unknown>
): ClaudeCodeOtelSideTableSignal | null {
  const sessionId = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.SessionId
  );
  const observedAt = isoFromEpochMs(eventTimeMsFrom(attributes, record));
  if (!(sessionId && observedAt)) {
    return null;
  }
  const statusCode = readHttpStatusCode(
    attributes,
    ClaudeCodeOtelAttributeKey.StatusCode
  );
  const attempt = readOptionalCount(
    attributes,
    ClaudeCodeOtelAttributeKey.Attempt
  );
  const durationMs = readOptionalCount(
    attributes,
    ClaudeCodeOtelAttributeKey.DurationMs
  );
  const serverFallbackHop = readOptionalCount(
    attributes,
    ClaudeCodeOtelAttributeKey.ServerFallbackHop
  );
  const hasCategory = readBoolean(
    attributes,
    ClaudeCodeOtelAttributeKey.HasCategory
  );
  const hasExplanation = readBoolean(
    attributes,
    ClaudeCodeOtelAttributeKey.HasExplanation
  );
  if (
    statusCode === null ||
    attempt === null ||
    durationMs === null ||
    serverFallbackHop === null ||
    hasCategory === null ||
    hasExplanation === null
  ) {
    return null;
  }
  return withoutUndefinedValues({
    type: ClaudeCodeOtelSignalType.ErrorEvent,
    errorKind,
    sessionId,
    observedAt,
    model: readString(attributes, ClaudeCodeOtelAttributeKey.Model),
    statusCode,
    attempt,
    errorCategory: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.ErrorCategory
    ),
    durationMs,
    requestId: readString(attributes, ClaudeCodeOtelAttributeKey.RequestId),
    clientRequestId: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.ClientRequestId
    ),
    refusalCategory: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.RefusalCategory
    ),
    serverFallbackHop,
    hasCategory,
    hasExplanation,
    errorName: readString(attributes, ClaudeCodeOtelAttributeKey.ErrorName),
    errorCode: readString(attributes, ClaudeCodeOtelAttributeKey.ErrorCode),
    ...eventCorrelationFrom(attributes),
  });
}

function readToolDecision(
  attributes: Record<string, unknown>
): ClaudeCodeToolDecision | undefined {
  const value = readString(attributes, ClaudeCodeOtelAttributeKey.Decision);
  if (
    value === ClaudeCodeToolDecision.Accept ||
    value === ClaudeCodeToolDecision.Reject
  ) {
    return value;
  }
  return undefined;
}

function readPermissionSource(
  attributes: Record<string, unknown>
): ClaudeCodePermissionSource | undefined {
  const value = readString(attributes, ClaudeCodeOtelAttributeKey.Source);
  if (value === undefined) {
    return undefined;
  }
  return isPermissionSource(value) ? value : ClaudeCodePermissionSource.Unknown;
}

function isPermissionSource(
  value: string
): value is ClaudeCodePermissionSource {
  return PERMISSION_SOURCES.has(value);
}
