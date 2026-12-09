import { withoutUndefinedValues } from "./claude-code-otel-attributes.js";
import {
  agreedAttributionDimensions,
  attributionKeyOf,
} from "./claude-code-otel-attribution.js";
import { sameEventCorrelation } from "./claude-code-otel-event-correlation.js";
import {
  isSessionIdentitySignal,
  mergeSessionIdentity,
} from "./claude-code-otel-identity.js";
import {
  authOccurrenceKeyOf,
  type ClaudeCodeActiveTimeSignal,
  type ClaudeCodeApiRequestSignal,
  type ClaudeCodeAuthEventSignal,
  type ClaudeCodeCostUsageSignal,
  type ClaudeCodeErrorEventSignal,
  type ClaudeCodeLinesOfCodeSignal,
  type ClaudeCodeLlmRequestSignal,
  type ClaudeCodeMcpServerConnectionSignal,
  type ClaudeCodeOtelSideTableSignal,
  ClaudeCodeOtelSignalType,
  type ClaudeCodePermissionDecisionSignal,
  type ClaudeCodePermissionModeChangeSignal,
  type ClaudeCodePluginEventSignal,
  type ClaudeCodeSessionStartSignal,
  type ClaudeCodeToolResultSignal,
  errorOccurrenceKeyOf,
  mcpConnectionKeyOf,
  pluginKeyOf,
  toolResultKeyOf,
} from "./claude-code-otel-signal-contract.js";

const SIGNAL_KEY_SEPARATOR = "\u0000";

export function aggregateCounterSignals(
  signals: ClaudeCodeOtelSideTableSignal[]
): ClaudeCodeOtelSideTableSignal[] {
  const costMerged = aggregateDeltaSignals(
    signals,
    isCostSignal,
    costKeyOf,
    mergedCostSignal
  );
  const linesMerged = aggregateDeltaSignals(
    costMerged,
    isLinesOfCodeSignal,
    linesOfCodeKeyOf,
    (existing, incoming) => ({
      ...existing,
      lineCount: existing.lineCount + incoming.lineCount,
    })
  );
  const startsMerged = aggregateDeltaSignals(
    linesMerged,
    isSessionStartSignal,
    sessionStartKeyOf,
    (existing, incoming) => ({
      ...existing,
      sessionCount: existing.sessionCount + incoming.sessionCount,
    })
  );
  return aggregateDeltaSignals(
    startsMerged,
    isActiveTimeSignal,
    activeTimeKeyOf,
    (existing, incoming) => ({
      ...existing,
      seconds: existing.seconds + incoming.seconds,
    })
  );
}

export function refuseLogSignalCollisions(
  signals: ClaudeCodeOtelSideTableSignal[]
): { signals: ClaudeCodeOtelSideTableSignal[]; refused: number } {
  let kept = signals;
  let refused = 0;
  for (const guard of Object.values(COLLISION_GUARDS)) {
    const result = guard(kept);
    kept = result.signals;
    refused += result.refused;
  }
  return { signals: kept, refused };
}

type ClaudeCodeOtelLogSignalType = Exclude<
  ClaudeCodeOtelSideTableSignal["type"],
  | typeof ClaudeCodeOtelSignalType.CostUsage
  | typeof ClaudeCodeOtelSignalType.LinesOfCode
  | typeof ClaudeCodeOtelSignalType.SessionStart
  | typeof ClaudeCodeOtelSignalType.ActiveTime
  | typeof ClaudeCodeOtelSignalType.SessionIdentity
>;

type ClaudeCodeOtelCollisionGuard = (
  signals: ClaudeCodeOtelSideTableSignal[]
) => { signals: ClaudeCodeOtelSideTableSignal[]; refused: number };

const COLLISION_GUARDS: Record<
  ClaudeCodeOtelLogSignalType,
  ClaudeCodeOtelCollisionGuard
> = {
  [ClaudeCodeOtelSignalType.ApiRequest]: (signals) =>
    refuseCollidingSignals(
      signals,
      isApiRequestSignal,
      apiRequestKeyOf,
      sameApiRequestObservation
    ),
  [ClaudeCodeOtelSignalType.PermissionDecision]: (signals) =>
    refuseCollidingSignals(
      signals,
      isPermissionDecisionSignal,
      permissionDecisionKeyOf,
      samePermissionDecisionOutcome
    ),
  [ClaudeCodeOtelSignalType.ErrorEvent]: (signals) =>
    refuseCollidingSignals(
      signals,
      isErrorEventSignal,
      errorEventKeyOf,
      sameErrorEventTaxonomy
    ),
  [ClaudeCodeOtelSignalType.PermissionModeChange]: (signals) =>
    refuseCollidingSignals(
      signals,
      isPermissionModeChangeSignal,
      permissionModeChangeKeyOf,
      samePermissionModeChangeTrigger
    ),
  [ClaudeCodeOtelSignalType.McpServerConnection]: (signals) =>
    refuseCollidingSignals(
      signals,
      isMcpServerConnectionSignal,
      mcpServerConnectionKeyOf,
      neverProvablyOneRecord
    ),
  [ClaudeCodeOtelSignalType.AuthEvent]: (signals) =>
    refuseCollidingSignals(
      signals,
      isAuthEventSignal,
      authEventKeyOf,
      sameEventCorrelation
    ),
  [ClaudeCodeOtelSignalType.PluginEvent]: (signals) =>
    refuseCollidingSignals(
      signals,
      isPluginEventSignal,
      pluginEventKeyOf,
      neverProvablyOneRecord
    ),
  [ClaudeCodeOtelSignalType.ToolResult]: (signals) =>
    refuseCollidingSignals(
      signals,
      isToolResultSignal,
      toolResultSignalKeyOf,
      sameToolResultDetail
    ),
  [ClaudeCodeOtelSignalType.LlmRequest]: (signals) =>
    refuseCollidingSignals(
      signals,
      isLlmRequestSignal,
      llmRequestKeyOf,
      sameLlmRequestMeasurements
    ),
};

function aggregateDeltaSignals<T extends ClaudeCodeOtelSideTableSignal>(
  signals: ClaudeCodeOtelSideTableSignal[],
  isTarget: (signal: ClaudeCodeOtelSideTableSignal) => signal is T,
  keyOf: (signal: T) => string,
  merge: (existing: T, incoming: T) => T
): ClaudeCodeOtelSideTableSignal[] {
  const aggregated: ClaudeCodeOtelSideTableSignal[] = [];
  const indexByKey = new Map<string, number>();
  for (const signal of signals) {
    if (!isTarget(signal)) {
      aggregated.push(signal);
      continue;
    }
    const key = keyOf(signal);
    const existingIndex = indexByKey.get(key);
    if (existingIndex === undefined) {
      indexByKey.set(key, aggregated.length);
      aggregated.push(signal);
      continue;
    }
    const existing = aggregated[existingIndex];
    if (existing !== undefined && isTarget(existing)) {
      aggregated[existingIndex] = merge(existing, signal);
    }
  }
  return aggregated;
}

function refuseCollidingSignals<T extends ClaudeCodeOtelSideTableSignal>(
  signals: ClaudeCodeOtelSideTableSignal[],
  isTarget: (signal: ClaudeCodeOtelSideTableSignal) => signal is T,
  keyOf: (signal: T) => string,
  isSame: (first: T, second: T) => boolean
): { signals: ClaudeCodeOtelSideTableSignal[]; refused: number } {
  const kept: ClaudeCodeOtelSideTableSignal[] = [];
  const seenByKey = new Map<string, T>();
  let refused = 0;
  for (const signal of signals) {
    if (!isTarget(signal)) {
      kept.push(signal);
      continue;
    }
    const key = keyOf(signal);
    const existing = seenByKey.get(key);
    if (existing === undefined) {
      seenByKey.set(key, signal);
      kept.push(signal);
      continue;
    }
    if (!isSame(existing, signal)) {
      refused += 1;
    }
  }
  return { signals: kept, refused };
}

function mergedCostSignal(
  existing: ClaudeCodeCostUsageSignal,
  incoming: ClaudeCodeCostUsageSignal
): ClaudeCodeCostUsageSignal {
  return withoutUndefinedValues({
    ...existing,
    costUsd: existing.costUsd + incoming.costUsd,
    ...agreedAttributionDimensions(existing, incoming),
  });
}

function isCostSignal(
  signal: ClaudeCodeOtelSideTableSignal
): signal is ClaudeCodeCostUsageSignal {
  return signal.type === ClaudeCodeOtelSignalType.CostUsage;
}

function isLinesOfCodeSignal(
  signal: ClaudeCodeOtelSideTableSignal
): signal is ClaudeCodeLinesOfCodeSignal {
  return signal.type === ClaudeCodeOtelSignalType.LinesOfCode;
}

function isSessionStartSignal(
  signal: ClaudeCodeOtelSideTableSignal
): signal is ClaudeCodeSessionStartSignal {
  return signal.type === ClaudeCodeOtelSignalType.SessionStart;
}

function isActiveTimeSignal(
  signal: ClaudeCodeOtelSideTableSignal
): signal is ClaudeCodeActiveTimeSignal {
  return signal.type === ClaudeCodeOtelSignalType.ActiveTime;
}

function isApiRequestSignal(
  signal: ClaudeCodeOtelSideTableSignal
): signal is ClaudeCodeApiRequestSignal {
  return signal.type === ClaudeCodeOtelSignalType.ApiRequest;
}

function isPermissionDecisionSignal(
  signal: ClaudeCodeOtelSideTableSignal
): signal is ClaudeCodePermissionDecisionSignal {
  return signal.type === ClaudeCodeOtelSignalType.PermissionDecision;
}

function isErrorEventSignal(
  signal: ClaudeCodeOtelSideTableSignal
): signal is ClaudeCodeErrorEventSignal {
  return signal.type === ClaudeCodeOtelSignalType.ErrorEvent;
}

function isPermissionModeChangeSignal(
  signal: ClaudeCodeOtelSideTableSignal
): signal is ClaudeCodePermissionModeChangeSignal {
  return signal.type === ClaudeCodeOtelSignalType.PermissionModeChange;
}

function isMcpServerConnectionSignal(
  signal: ClaudeCodeOtelSideTableSignal
): signal is ClaudeCodeMcpServerConnectionSignal {
  return signal.type === ClaudeCodeOtelSignalType.McpServerConnection;
}

function isAuthEventSignal(
  signal: ClaudeCodeOtelSideTableSignal
): signal is ClaudeCodeAuthEventSignal {
  return signal.type === ClaudeCodeOtelSignalType.AuthEvent;
}

function isPluginEventSignal(
  signal: ClaudeCodeOtelSideTableSignal
): signal is ClaudeCodePluginEventSignal {
  return signal.type === ClaudeCodeOtelSignalType.PluginEvent;
}

function isToolResultSignal(
  signal: ClaudeCodeOtelSideTableSignal
): signal is ClaudeCodeToolResultSignal {
  return signal.type === ClaudeCodeOtelSignalType.ToolResult;
}

function costKeyOf(signal: ClaudeCodeCostUsageSignal): string {
  return joinSignalKey([
    signal.sessionId,
    signal.model,
    signal.observedAt,
    attributionKeyOf(signal),
  ]);
}

function linesOfCodeKeyOf(signal: ClaudeCodeLinesOfCodeSignal): string {
  return joinSignalKey([
    signal.sessionId,
    signal.model,
    signal.observedAt,
    signal.changeType,
  ]);
}

function sessionStartKeyOf(signal: ClaudeCodeSessionStartSignal): string {
  return joinSignalKey([signal.sessionId, signal.observedAt, signal.startType]);
}

function activeTimeKeyOf(signal: ClaudeCodeActiveTimeSignal): string {
  return joinSignalKey([
    signal.sessionId,
    signal.observedAt,
    signal.activityType,
  ]);
}

function apiRequestKeyOf(signal: ClaudeCodeApiRequestSignal): string {
  return joinSignalKey([signal.sessionId, signal.startedAt, signal.model]);
}

function permissionDecisionKeyOf(
  signal: ClaudeCodePermissionDecisionSignal
): string {
  return joinSignalKey([signal.sessionId, signal.toolName, signal.observedAt]);
}

function errorEventKeyOf(signal: ClaudeCodeErrorEventSignal): string {
  return joinSignalKey([
    signal.sessionId,
    signal.errorKind,
    signal.observedAt,
    errorOccurrenceKeyOf(signal),
  ]);
}

function permissionModeChangeKeyOf(
  signal: ClaudeCodePermissionModeChangeSignal
): string {
  return joinSignalKey([
    signal.sessionId,
    signal.observedAt,
    signal.fromMode,
    signal.toMode,
  ]);
}

function mcpServerConnectionKeyOf(
  signal: ClaudeCodeMcpServerConnectionSignal
): string {
  return joinSignalKey([
    signal.sessionId,
    signal.observedAt,
    signal.status,
    mcpConnectionKeyOf(signal),
  ]);
}

function authEventKeyOf(signal: ClaudeCodeAuthEventSignal): string {
  return joinSignalKey([
    signal.sessionId,
    signal.observedAt,
    signal.action,
    authOccurrenceKeyOf(signal),
  ]);
}

function pluginEventKeyOf(signal: ClaudeCodePluginEventSignal): string {
  return joinSignalKey([
    signal.sessionId,
    signal.lifecycle,
    signal.observedAt,
    pluginKeyOf(signal),
  ]);
}

function toolResultSignalKeyOf(signal: ClaudeCodeToolResultSignal): string {
  return joinSignalKey([
    signal.sessionId,
    signal.toolName,
    signal.observedAt,
    toolResultKeyOf(signal),
  ]);
}

const API_REQUEST_COMPARED_FIELDS: Record<
  keyof ClaudeCodeApiRequestSignal,
  ((signal: ClaudeCodeApiRequestSignal) => number | string | undefined) | null
> = {
  type: null,
  sessionId: null,
  model: null,
  startedAt: null,
  durationMs: (signal) => signal.durationMs,
  costUsd: (signal) => signal.costUsd,
  costUsdMicros: (signal) => signal.costUsdMicros,
  inputTokens: (signal) => signal.inputTokens,
  outputTokens: (signal) => signal.outputTokens,
  cacheReadTokens: (signal) => signal.cacheReadTokens,
  cacheCreationTokens: (signal) => signal.cacheCreationTokens,
  requestId: (signal) => signal.requestId,
  clientRequestId: (signal) => signal.clientRequestId,
  promptId: (signal) => signal.promptId,
  messageUuid: (signal) => signal.messageUuid,
  workflowRunId: (signal) => signal.workflowRunId,
  workflowName: (signal) => signal.workflowName,
};

function sameApiRequestObservation(
  first: ClaudeCodeApiRequestSignal,
  second: ClaudeCodeApiRequestSignal
): boolean {
  return Object.values(API_REQUEST_COMPARED_FIELDS).every(
    (read) => read === null || read(first) === read(second)
  );
}

function samePermissionDecisionOutcome(
  first: ClaudeCodePermissionDecisionSignal,
  second: ClaudeCodePermissionDecisionSignal
): boolean {
  return (
    first.decision === second.decision &&
    first.source === second.source &&
    first.toolUseId === second.toolUseId &&
    sameEventCorrelation(first, second)
  );
}

function sameErrorEventTaxonomy(
  first: ClaudeCodeErrorEventSignal,
  second: ClaudeCodeErrorEventSignal
): boolean {
  return (
    first.model === second.model &&
    first.statusCode === second.statusCode &&
    first.errorCategory === second.errorCategory &&
    first.durationMs === second.durationMs &&
    sameEventCorrelation(first, second)
  );
}

function samePermissionModeChangeTrigger(
  first: ClaudeCodePermissionModeChangeSignal,
  second: ClaudeCodePermissionModeChangeSignal
): boolean {
  return (
    first.trigger === second.trigger && sameEventCorrelation(first, second)
  );
}

function neverProvablyOneRecord(): boolean {
  return false;
}

function sameToolResultDetail(
  first: ClaudeCodeToolResultSignal,
  second: ClaudeCodeToolResultSignal
): boolean {
  return (
    first.success === second.success &&
    first.errorType === second.errorType &&
    first.toolInputSizeBytes === second.toolInputSizeBytes &&
    first.toolResultSizeBytes === second.toolResultSizeBytes &&
    first.mcpServerScope === second.mcpServerScope &&
    sameEventCorrelation(first, second)
  );
}

function isLlmRequestSignal(
  signal: ClaudeCodeOtelSideTableSignal
): signal is ClaudeCodeLlmRequestSignal {
  return signal.type === ClaudeCodeOtelSignalType.LlmRequest;
}

function llmRequestKeyOf(signal: ClaudeCodeLlmRequestSignal): string {
  return joinSignalKey([signal.traceId, signal.spanId]);
}

type LlmRequestFieldValue = string | number | boolean | undefined;

const LLM_REQUEST_MEASUREMENTS: Record<
  keyof ClaudeCodeLlmRequestSignal,
  ((signal: ClaudeCodeLlmRequestSignal) => LlmRequestFieldValue) | null
> = {
  type: null,
  traceId: null,
  spanId: null,
  sessionId: (signal) => signal.sessionId,
  parentSpanId: (signal) => signal.parentSpanId,
  startedAt: (signal) => signal.startedAt,
  model: (signal) => signal.model,
  querySource: (signal) => signal.querySource,
  speed: (signal) => signal.speed,
  requestContext: (signal) => signal.requestContext,
  durationMs: (signal) => signal.durationMs,
  ttftMs: (signal) => signal.ttftMs,
  stopReason: (signal) => signal.stopReason,
  finishReasons: (signal) => signal.finishReasons,
  responseHasToolCall: (signal) => signal.responseHasToolCall,
  attempt: (signal) => signal.attempt,
  success: (signal) => signal.success,
  statusCode: (signal) => signal.statusCode,
  requestId: (signal) => signal.requestId,
  clientRequestId: (signal) => signal.clientRequestId,
  responseId: (signal) => signal.responseId,
  agentId: (signal) => signal.agentId,
  parentAgentId: (signal) => signal.parentAgentId,
  workflowRunId: (signal) => signal.workflowRunId,
  workflowName: (signal) => signal.workflowName,
  inputTokens: (signal) => signal.inputTokens,
  outputTokens: (signal) => signal.outputTokens,
  cacheReadTokens: (signal) => signal.cacheReadTokens,
  cacheCreationTokens: (signal) => signal.cacheCreationTokens,
};

function sameLlmRequestMeasurements(
  first: ClaudeCodeLlmRequestSignal,
  second: ClaudeCodeLlmRequestSignal
): boolean {
  return Object.values(LLM_REQUEST_MEASUREMENTS).every(
    (read) => read === null || read(first) === read(second)
  );
}

function joinSignalKey(parts: readonly string[]): string {
  return parts.join(SIGNAL_KEY_SEPARATOR);
}

export function mergeSessionIdentitySignals(
  signals: ClaudeCodeOtelSideTableSignal[]
): ClaudeCodeOtelSideTableSignal[] {
  return aggregateDeltaSignals(
    signals,
    isSessionIdentitySignal,
    (signal) => signal.sessionId,
    mergeSessionIdentity
  );
}
