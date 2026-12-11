import { canStoreAuthoritativeCostUsd } from "@repo/api/src/constants";
import { z } from "zod";
import { safeStorageTokenCountSchema } from "../cost/token-counts.js";
import { joinKeyParts } from "./claude-code-otel-key-encoding.js";

export const ClaudeCodeOtelSignalType = {
  CostUsage: "cost_usage",
  PermissionDecision: "permission_decision",
  ApiRequest: "api_request",
  TokenUsage: "token_usage",
  ErrorEvent: "error_event",
  PermissionModeChange: "permission_mode_change",
  McpServerConnection: "mcp_server_connection",
  AuthEvent: "auth_event",
  PluginEvent: "plugin_event",
  LinesOfCode: "lines_of_code",
  SessionStart: "session_start",
  ToolResult: "tool_result",
  ActiveTime: "active_time",
  SessionIdentity: "session_identity",
  LlmRequest: "llm_request",
} as const;
export type ClaudeCodeOtelSignalType =
  (typeof ClaudeCodeOtelSignalType)[keyof typeof ClaudeCodeOtelSignalType];

export const ClaudeCodeOtelWarningSignalType = {
  Unknown: "unknown",
} as const;
export type ClaudeCodeOtelWarningSignalType =
  | ClaudeCodeOtelSignalType
  | (typeof ClaudeCodeOtelWarningSignalType)[keyof typeof ClaudeCodeOtelWarningSignalType];

export const ClaudeCodePermissionDecision = {
  Allow: "allow",
  Deny: "deny",
} as const;
export type ClaudeCodePermissionDecision =
  (typeof ClaudeCodePermissionDecision)[keyof typeof ClaudeCodePermissionDecision];

export const ClaudeCodePermissionSource = {
  Config: "config",
  Hook: "hook",
  UserPermanent: "user_permanent",
  UserTemporary: "user_temporary",
  UserAbort: "user_abort",
  UserReject: "user_reject",
  Unknown: "unknown",
} as const;
export type ClaudeCodePermissionSource =
  (typeof ClaudeCodePermissionSource)[keyof typeof ClaudeCodePermissionSource];

export const ClaudeCodeActivityType = {
  User: "user",
  Cli: "cli",
} as const;
export type ClaudeCodeActivityType =
  (typeof ClaudeCodeActivityType)[keyof typeof ClaudeCodeActivityType];

export const ClaudeCodeErrorKind = {
  ApiError: "api_error",
  ApiRefusal: "api_refusal",
  InternalError: "internal_error",
} as const;
export type ClaudeCodeErrorKind =
  (typeof ClaudeCodeErrorKind)[keyof typeof ClaudeCodeErrorKind];

export const ClaudeCodePluginLifecycle = {
  Installed: "installed",
  Loaded: "loaded",
} as const;
export type ClaudeCodePluginLifecycle =
  (typeof ClaudeCodePluginLifecycle)[keyof typeof ClaudeCodePluginLifecycle];

export const ClaudeCodeOtelTableName = {
  CostEvent: "claude_code_cost_event",
  PermissionEvent: "claude_code_permission_event",
  ApiRequest: "claude_code_api_request",
  TokenUsage: "token_usage",
  ErrorEvent: "claude_code_error_event",
  PermissionModeChange: "claude_code_permission_mode_change",
  McpServerConnection: "claude_code_mcp_server_connection",
  AuthEvent: "claude_code_auth_event",
  PluginEvent: "claude_code_plugin_event",
  LinesOfCode: "claude_code_lines_of_code",
  SessionStart: "claude_code_session_start",
  ToolResult: "claude_code_tool_result",
  ActiveTime: "claude_code_active_time",
  SessionIdentity: "claude_code_session_identity",
  LlmRequest: "claude_code_llm_request",
} as const;
export type ClaudeCodeOtelTableName =
  (typeof ClaudeCodeOtelTableName)[keyof typeof ClaudeCodeOtelTableName];

export type ClaudeCodeOtelSignal = z.infer<typeof claudeCodeOtelSignalSchema>;

export type ClaudeCodeCostUsageSignal = Extract<
  ClaudeCodeOtelSignal,
  { type: typeof ClaudeCodeOtelSignalType.CostUsage }
>;

export type ClaudeCodeErrorEventSignal = Extract<
  ClaudeCodeOtelSignal,
  { type: typeof ClaudeCodeOtelSignalType.ErrorEvent }
>;

export type ClaudeCodePermissionModeChangeSignal = Extract<
  ClaudeCodeOtelSignal,
  { type: typeof ClaudeCodeOtelSignalType.PermissionModeChange }
>;

export type ClaudeCodeMcpServerConnectionSignal = Extract<
  ClaudeCodeOtelSignal,
  { type: typeof ClaudeCodeOtelSignalType.McpServerConnection }
>;

export type ClaudeCodeAuthEventSignal = Extract<
  ClaudeCodeOtelSignal,
  { type: typeof ClaudeCodeOtelSignalType.AuthEvent }
>;

export type ClaudeCodePluginEventSignal = Extract<
  ClaudeCodeOtelSignal,
  { type: typeof ClaudeCodeOtelSignalType.PluginEvent }
>;

export type ClaudeCodeLinesOfCodeSignal = Extract<
  ClaudeCodeOtelSignal,
  { type: typeof ClaudeCodeOtelSignalType.LinesOfCode }
>;

export type ClaudeCodeSessionStartSignal = Extract<
  ClaudeCodeOtelSignal,
  { type: typeof ClaudeCodeOtelSignalType.SessionStart }
>;

export type ClaudeCodeToolResultSignal = Extract<
  ClaudeCodeOtelSignal,
  { type: typeof ClaudeCodeOtelSignalType.ToolResult }
>;

export type ClaudeCodeActiveTimeSignal = Extract<
  ClaudeCodeOtelSignal,
  { type: typeof ClaudeCodeOtelSignalType.ActiveTime }
>;

export type ClaudeCodeSessionIdentitySignal = Extract<
  ClaudeCodeOtelSignal,
  { type: typeof ClaudeCodeOtelSignalType.SessionIdentity }
>;

export type ClaudeCodeLlmRequestSignal = Extract<
  ClaudeCodeOtelSignal,
  { type: typeof ClaudeCodeOtelSignalType.LlmRequest }
>;

export type ClaudeCodeApiRequestSignal = Extract<
  ClaudeCodeOtelSignal,
  { type: typeof ClaudeCodeOtelSignalType.ApiRequest }
>;

export type ClaudeCodePermissionDecisionSignal = Extract<
  ClaudeCodeOtelSignal,
  { type: typeof ClaudeCodeOtelSignalType.PermissionDecision }
>;

export type ClaudeCodeOtelSideTableSignal = Exclude<
  ClaudeCodeOtelSignal,
  { type: typeof ClaudeCodeOtelSignalType.TokenUsage }
>;

export type ClaudeCodeEventCorrelation = z.infer<typeof eventCorrelationSchema>;

const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const isoTimestampSchema = z.string().trim().min(1).refine(isValidTimestamp, {
  message: "must be a valid timestamp",
});
const nonEmptyStringSchema = z.string().trim().min(1);
const finiteNonNegativeNumberSchema = z.number().finite().nonnegative();
const nonNegativeIntegerSchema = z.number().int().nonnegative();
const baseSignalSchema = z.object({
  sessionId: nonEmptyStringSchema,
});
const tokenCountsSchema = z.object({
  inputTokens: safeStorageTokenCountSchema,
  outputTokens: safeStorageTokenCountSchema,
  cacheReadTokens: safeStorageTokenCountSchema,
  cacheCreationTokens: safeStorageTokenCountSchema,
});
const componentAttributionSchema = z.object({
  agentName: nonEmptyStringSchema.optional(),
  skillName: nonEmptyStringSchema.optional(),
  pluginName: nonEmptyStringSchema.optional(),
  marketplaceName: nonEmptyStringSchema.optional(),
  mcpServerName: nonEmptyStringSchema.optional(),
  mcpToolName: nonEmptyStringSchema.optional(),
  querySource: nonEmptyStringSchema.optional(),
  speed: nonEmptyStringSchema.optional(),
  effort: nonEmptyStringSchema.optional(),
});
const eventCorrelationSchema = z.object({
  promptId: nonEmptyStringSchema.optional(),
  messageUuid: nonEmptyStringSchema.optional(),
  workflowRunId: nonEmptyStringSchema.optional(),
  workflowName: nonEmptyStringSchema.optional(),
});
const costUsageSignalSchema = baseSignalSchema.extend({
  type: z.literal(ClaudeCodeOtelSignalType.CostUsage),
  model: nonEmptyStringSchema,
  observedAt: isoTimestampSchema,
  costUsd: finiteNonNegativeNumberSchema.refine(canStoreAuthoritativeCostUsd),
  ...componentAttributionSchema.shape,
});
const permissionDecisionSignalSchema = baseSignalSchema.extend({
  type: z.literal(ClaudeCodeOtelSignalType.PermissionDecision),
  toolName: nonEmptyStringSchema,
  observedAt: isoTimestampSchema,
  decision: z.enum(ClaudeCodePermissionDecision),
  source: z.enum(ClaudeCodePermissionSource),
  toolUseId: nonEmptyStringSchema.optional(),
  ...eventCorrelationSchema.shape,
});
const apiRequestSignalSchema = baseSignalSchema.extend({
  type: z.literal(ClaudeCodeOtelSignalType.ApiRequest),
  model: nonEmptyStringSchema,
  startedAt: isoTimestampSchema,
  durationMs: nonNegativeIntegerSchema,
  costUsd: finiteNonNegativeNumberSchema,
  costUsdMicros: safeStorageTokenCountSchema.optional(),
  requestId: nonEmptyStringSchema.optional(),
  clientRequestId: nonEmptyStringSchema.optional(),
  ...tokenCountsSchema.shape,
  ...eventCorrelationSchema.shape,
});
const tokenUsageSignalSchema = baseSignalSchema.extend({
  type: z.literal(ClaudeCodeOtelSignalType.TokenUsage),
  model: nonEmptyStringSchema,
  observedAt: isoTimestampSchema.optional(),
  ...tokenCountsSchema.shape,
});
const httpStatusCodeSchema = z.number().int().min(100).max(599);
const errorEventSignalSchema = baseSignalSchema.extend({
  type: z.literal(ClaudeCodeOtelSignalType.ErrorEvent),
  errorKind: z.enum(ClaudeCodeErrorKind),
  observedAt: isoTimestampSchema,
  model: nonEmptyStringSchema.optional(),
  statusCode: httpStatusCodeSchema.optional(),
  attempt: nonNegativeIntegerSchema.optional(),
  errorCategory: nonEmptyStringSchema.optional(),
  durationMs: nonNegativeIntegerSchema.optional(),
  requestId: nonEmptyStringSchema.optional(),
  clientRequestId: nonEmptyStringSchema.optional(),
  refusalCategory: nonEmptyStringSchema.optional(),
  serverFallbackHop: nonNegativeIntegerSchema.optional(),
  hasCategory: z.boolean().optional(),
  hasExplanation: z.boolean().optional(),
  errorName: nonEmptyStringSchema.optional(),
  errorCode: nonEmptyStringSchema.optional(),
  ...eventCorrelationSchema.shape,
});
const permissionModeChangeSignalSchema = baseSignalSchema.extend({
  type: z.literal(ClaudeCodeOtelSignalType.PermissionModeChange),
  observedAt: isoTimestampSchema,
  fromMode: nonEmptyStringSchema,
  toMode: nonEmptyStringSchema,
  trigger: nonEmptyStringSchema.optional(),
  ...eventCorrelationSchema.shape,
});
const mcpServerConnectionSignalSchema = baseSignalSchema.extend({
  type: z.literal(ClaudeCodeOtelSignalType.McpServerConnection),
  observedAt: isoTimestampSchema,
  status: nonEmptyStringSchema,
  transportType: nonEmptyStringSchema.optional(),
  serverScope: nonEmptyStringSchema.optional(),
  durationMs: nonNegativeIntegerSchema.optional(),
  errorCode: nonEmptyStringSchema.optional(),
  isPlugin: z.boolean().optional(),
  pluginIdHash: nonEmptyStringSchema.optional(),
  ...eventCorrelationSchema.shape,
});
const authEventSignalSchema = baseSignalSchema.extend({
  type: z.literal(ClaudeCodeOtelSignalType.AuthEvent),
  observedAt: isoTimestampSchema,
  action: nonEmptyStringSchema,
  success: z.boolean().optional(),
  authMethod: nonEmptyStringSchema.optional(),
  errorCategory: nonEmptyStringSchema.optional(),
  statusCode: httpStatusCodeSchema.optional(),
  ...eventCorrelationSchema.shape,
});
const pluginEventSignalSchema = baseSignalSchema.extend({
  type: z.literal(ClaudeCodeOtelSignalType.PluginEvent),
  observedAt: isoTimestampSchema,
  lifecycle: z.enum(ClaudeCodePluginLifecycle),
  pluginName: nonEmptyStringSchema.optional(),
  pluginVersion: nonEmptyStringSchema.optional(),
  marketplaceName: nonEmptyStringSchema.optional(),
  marketplaceIsOfficial: z.boolean().optional(),
  installTrigger: nonEmptyStringSchema.optional(),
  ...eventCorrelationSchema.shape,
});
const linesOfCodeSignalSchema = baseSignalSchema.extend({
  type: z.literal(ClaudeCodeOtelSignalType.LinesOfCode),
  model: nonEmptyStringSchema,
  observedAt: isoTimestampSchema,
  changeType: nonEmptyStringSchema,
  lineCount: safeStorageTokenCountSchema,
});
const sessionStartSignalSchema = baseSignalSchema.extend({
  type: z.literal(ClaudeCodeOtelSignalType.SessionStart),
  observedAt: isoTimestampSchema,
  startType: nonEmptyStringSchema,
  sessionCount: safeStorageTokenCountSchema,
});
const toolResultSignalSchema = baseSignalSchema.extend({
  type: z.literal(ClaudeCodeOtelSignalType.ToolResult),
  observedAt: isoTimestampSchema,
  toolName: nonEmptyStringSchema,
  toolUseId: nonEmptyStringSchema.optional(),
  success: z.boolean().optional(),
  errorType: nonEmptyStringSchema.optional(),
  toolInputSizeBytes: safeStorageTokenCountSchema.optional(),
  toolResultSizeBytes: safeStorageTokenCountSchema.optional(),
  mcpServerScope: nonEmptyStringSchema.optional(),
  ...eventCorrelationSchema.shape,
});
const activeTimeSignalSchema = baseSignalSchema.extend({
  type: z.literal(ClaudeCodeOtelSignalType.ActiveTime),
  observedAt: isoTimestampSchema,
  activityType: z.enum(ClaudeCodeActivityType),
  seconds: finiteNonNegativeNumberSchema,
});
const sessionIdentifierSchemas = {
  organizationId: nonEmptyStringSchema.optional(),
  userAccountUuid: nonEmptyStringSchema.optional(),
  userAccountId: nonEmptyStringSchema.optional(),
  identitySource: nonEmptyStringSchema.optional(),
  terminalType: nonEmptyStringSchema.optional(),
  appVersion: nonEmptyStringSchema.optional(),
  appEntrypoint: nonEmptyStringSchema.optional(),
};
const SESSION_IDENTIFIER_KEYS = Object.keys(
  sessionIdentifierSchemas
) as readonly (keyof typeof sessionIdentifierSchemas)[];
const sessionIdentitySignalSchema = baseSignalSchema
  .extend({
    type: z.literal(ClaudeCodeOtelSignalType.SessionIdentity),
    observedAt: isoTimestampSchema,
    ...sessionIdentifierSchemas,
  })
  .refine(
    (signal) =>
      SESSION_IDENTIFIER_KEYS.some((key) => signal[key] !== undefined),
    {
      error:
        "a session identity resolved no identifier: an all-NULL row cannot be told from a session attributed to an empty account",
    }
  );

const llmRequestSignalSchema = baseSignalSchema.extend({
  type: z.literal(ClaudeCodeOtelSignalType.LlmRequest),
  traceId: nonEmptyStringSchema,
  spanId: nonEmptyStringSchema,
  parentSpanId: nonEmptyStringSchema.optional(),
  startedAt: isoTimestampSchema,
  model: nonEmptyStringSchema.optional(),
  querySource: nonEmptyStringSchema.optional(),
  speed: nonEmptyStringSchema.optional(),
  requestContext: nonEmptyStringSchema.optional(),
  durationMs: nonNegativeIntegerSchema.optional(),
  ttftMs: nonNegativeIntegerSchema.optional(),
  stopReason: nonEmptyStringSchema.optional(),
  finishReasons: nonEmptyStringSchema.optional(),
  responseHasToolCall: z.boolean().optional(),
  attempt: nonNegativeIntegerSchema.optional(),
  success: z.boolean().optional(),
  statusCode: httpStatusCodeSchema.optional(),
  requestId: nonEmptyStringSchema.optional(),
  clientRequestId: nonEmptyStringSchema.optional(),
  responseId: nonEmptyStringSchema.optional(),
  agentId: nonEmptyStringSchema.optional(),
  parentAgentId: nonEmptyStringSchema.optional(),
  workflowRunId: nonEmptyStringSchema.optional(),
  workflowName: nonEmptyStringSchema.optional(),
  ...tokenCountsSchema.shape,
});
const claudeCodeOtelSignalSchema = z.discriminatedUnion("type", [
  costUsageSignalSchema,
  permissionDecisionSignalSchema,
  apiRequestSignalSchema,
  tokenUsageSignalSchema,
  errorEventSignalSchema,
  permissionModeChangeSignalSchema,
  mcpServerConnectionSignalSchema,
  authEventSignalSchema,
  pluginEventSignalSchema,
  linesOfCodeSignalSchema,
  sessionStartSignalSchema,
  toolResultSignalSchema,
  activeTimeSignalSchema,
  sessionIdentitySignalSchema,
  llmRequestSignalSchema,
]);

export const claudeCodeOtelSignalTypeSchema = z.enum(ClaudeCodeOtelSignalType);

export function parseClaudeCodeOtelSignal(event: unknown) {
  return claudeCodeOtelSignalSchema.safeParse(event);
}

function isValidTimestamp(value: string): boolean {
  if (!ISO_TIMESTAMP_RE.test(value)) {
    return false;
  }
  const timestamp = new Date(value);
  return (
    Number.isFinite(timestamp.valueOf()) && timestamp.toISOString() === value
  );
}

function derivedKeyOf(parts: readonly (string | undefined)[]): string {
  if (parts.every((part) => part === undefined)) {
    return "";
  }
  return joinKeyParts(parts);
}

export function errorOccurrenceKeyOf(
  event: ClaudeCodeErrorEventSignal
): string {
  return derivedKeyOf([
    event.attempt?.toString(),
    event.requestId,
    event.clientRequestId,
    event.errorName,
    event.errorCode,
    event.refusalCategory,
    event.serverFallbackHop?.toString(),
    event.hasCategory?.toString(),
    event.hasExplanation?.toString(),
  ]);
}

export function mcpConnectionKeyOf(
  event: ClaudeCodeMcpServerConnectionSignal
): string {
  return derivedKeyOf([
    event.transportType,
    event.serverScope,
    event.isPlugin?.toString(),
    event.pluginIdHash,
    event.errorCode,
  ]);
}

export function authOccurrenceKeyOf(event: ClaudeCodeAuthEventSignal): string {
  return derivedKeyOf([
    event.authMethod,
    event.success?.toString(),
    event.errorCategory,
    event.statusCode?.toString(),
  ]);
}

export function pluginKeyOf(event: ClaudeCodePluginEventSignal): string {
  return derivedKeyOf([
    event.pluginName,
    event.pluginVersion,
    event.marketplaceName,
  ]);
}

export function toolResultKeyOf(event: ClaudeCodeToolResultSignal): string {
  return derivedKeyOf([event.toolUseId]);
}
