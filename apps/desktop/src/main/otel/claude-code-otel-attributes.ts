import { numberFromOtlpValue } from "@repo/shared-platform/otlp/decode-utilities";
import type { ClaudeCodeAttributionAttributeKey } from "./claude-code-otel-attribution.js";

export const ClaudeCodeOtelAttributeKey = {
  SessionId: "session.id",
  Model: "model",
  EventName: "event.name",
  EventTimestamp: "event.timestamp",
  ToolName: "tool_name",
  Decision: "decision",
  Source: "source",
  CostUsd: "cost_usd",
  DurationMs: "duration_ms",
  InputTokens: "input_tokens",
  OutputTokens: "output_tokens",
  CacheReadTokens: "cache_read_tokens",
  CacheCreationTokens: "cache_creation_tokens",
  StatusCode: "status_code",
  Attempt: "attempt",
  ErrorCategory: "error_category",
  RequestId: "request_id",
  ClientRequestId: "client_request_id",
  RefusalCategory: "category",
  ServerFallbackHop: "server_fallback_hop",
  HasCategory: "has_category",
  HasExplanation: "has_explanation",
  ErrorName: "error_name",
  ErrorCode: "error_code",
  FromMode: "from_mode",
  ToMode: "to_mode",
  Trigger: "trigger",
  Status: "status",
  TransportType: "transport_type",
  ServerScope: "server_scope",
  IsPlugin: "is_plugin",
  PluginIdHash: "plugin_id_hash",
  Action: "action",
  Success: "success",
  AuthMethod: "auth_method",
  PluginVersion: "plugin.version",
  MarketplaceIsOfficial: "marketplace.is_official",
  InstallTrigger: "install.trigger",
  MeasurementType: "type",
  StartType: "start_type",
  ToolUseId: "tool_use_id",
  ToolInputSizeBytes: "tool_input_size_bytes",
  ToolResultSizeBytes: "tool_result_size_bytes",
  McpServerScope: "mcp_server_scope",
  ErrorType: "error_type",
  CostUsdMicros: "cost_usd_micros",
  TtftMs: "ttft_ms",
  StopReason: "stop_reason",
  FinishReasons: "gen_ai.response.finish_reasons",
  ResponseHasToolCall: "response.has_tool_call",
  RequestModel: "gen_ai.request.model",
  RequestContext: "llm_request.context",
  ResponseId: "gen_ai.response.id",
  AgentId: "agent_id",
  ParentAgentId: "parent_agent_id",
  PromptId: "prompt.id",
  MessageUuid: "message.uuid",
  WorkflowRunId: "workflow.run_id",
  WorkflowName: "workflow.name",
  OrganizationId: "organization.id",
  UserAccountUuid: "user.account_uuid",
  UserAccountId: "user.account_id",
  IdentitySource: "identity.source",
  TerminalType: "terminal.type",
  AppVersion: "app.version",
  AppEntrypoint: "app.entrypoint",
} as const;
export type ClaudeCodeOtelAttributeKey =
  (typeof ClaudeCodeOtelAttributeKey)[keyof typeof ClaudeCodeOtelAttributeKey];

export type ClaudeCodeReadableAttributeKey =
  | ClaudeCodeOtelAttributeKey
  | ClaudeCodeAttributionAttributeKey;

const MS_PER_NANO = 1_000_000n;

const ZONED_DATE_TIME_RE = /T[\d:.]+(?:[Zz]|[+-]\d{2}:?\d{2})$/;

const HTTP_STATUS_MIN = 100;
const HTTP_STATUS_MAX = 599;

const BOOLEAN_SPELLINGS = new Map<string, boolean>([
  ["true", true],
  ["false", false],
  ["1", true],
  ["0", false],
]);

export function readString(
  attributes: Record<string, unknown>,
  key: ClaudeCodeReadableAttributeKey
): string | undefined {
  const value = attributes[key];
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function readOptionalString(
  attributes: Record<string, unknown>,
  key: ClaudeCodeReadableAttributeKey
): string | null | undefined {
  if (!(key in attributes)) {
    return undefined;
  }
  const value = attributes[key];
  if (typeof value !== "string") {
    return null;
  }
  return trimmedString(value);
}

export function trimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function readNonNegativeNumber(
  attributes: Record<string, unknown>,
  key: ClaudeCodeReadableAttributeKey
): number | undefined {
  return nonNegativeMeasurement(numberFromOtlpValue(attributes[key]));
}

export function nonNegativeMeasurement(
  value: number | undefined
): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return value;
}

export function readNonNegativeInteger(
  attributes: Record<string, unknown>,
  key: ClaudeCodeReadableAttributeKey
): number | undefined {
  const value = readNonNegativeNumber(attributes, key);
  if (value === undefined || !Number.isSafeInteger(value)) {
    return undefined;
  }
  return value;
}

export function readBoolean(
  attributes: Record<string, unknown>,
  key: ClaudeCodeReadableAttributeKey
): boolean | null | undefined {
  if (!(key in attributes)) {
    return undefined;
  }
  const value = attributes[key];
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value !== "string" && typeof value !== "number") {
    return null;
  }
  return BOOLEAN_SPELLINGS.get(String(value).trim().toLowerCase()) ?? null;
}

export function readTokenCount(
  attributes: Record<string, unknown>,
  key: ClaudeCodeReadableAttributeKey
): number | null {
  if (!(key in attributes)) {
    return 0;
  }
  return readNonNegativeInteger(attributes, key) ?? null;
}

export function readOptionalCount(
  attributes: Record<string, unknown>,
  key: ClaudeCodeReadableAttributeKey
): number | null | undefined {
  if (!(key in attributes)) {
    return undefined;
  }
  return readNonNegativeInteger(attributes, key) ?? null;
}

export function readHttpStatusCode(
  attributes: Record<string, unknown>,
  key: ClaudeCodeReadableAttributeKey
): number | null | undefined {
  const value = readOptionalCount(attributes, key);
  if (value === undefined || value === null) {
    return value;
  }
  return value >= HTTP_STATUS_MIN && value <= HTTP_STATUS_MAX ? value : null;
}

export function eventTimeMsFrom(
  attributes: Record<string, unknown>,
  record: Record<string, unknown>
): number | undefined {
  const stamped = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.EventTimestamp
  );
  const parsed =
    stamped !== undefined && ZONED_DATE_TIME_RE.test(stamped)
      ? Date.parse(stamped)
      : Number.NaN;
  if (Number.isFinite(parsed)) {
    return parsed;
  }
  return epochMsFromUnixNano(record.timeUnixNano);
}

export function epochMsFromUnixNano(value: unknown): number | undefined {
  if (typeof value !== "string" && typeof value !== "number") {
    return undefined;
  }
  let nanos: bigint;
  try {
    nanos = BigInt(value);
  } catch {
    return undefined;
  }
  if (nanos <= 0n) {
    return undefined;
  }
  const millis = Number(nanos / MS_PER_NANO);
  return Number.isSafeInteger(millis) ? millis : undefined;
}

export function isoFromUnixNano(value: unknown): string | undefined {
  return isoFromEpochMs(epochMsFromUnixNano(value));
}

export function isoFromEpochMs(millis: number | undefined): string | undefined {
  if (millis === undefined || millis < 0) {
    return undefined;
  }
  const date = new Date(millis);
  return Number.isFinite(date.valueOf()) ? date.toISOString() : undefined;
}

export function withoutUndefinedValues<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined)
  ) as T;
}

export function readStringList(
  attributes: Record<string, unknown>,
  key: ClaudeCodeReadableAttributeKey
): string | null | undefined {
  if (!(key in attributes)) {
    return undefined;
  }
  const value = attributes[key];
  if (typeof value === "string") {
    return trimmedString(value);
  }
  if (!Array.isArray(value)) {
    return null;
  }
  const members: string[] = [];
  for (const member of value) {
    const trimmed = trimmedString(member);
    if (trimmed === undefined) {
      return null;
    }
    members.push(trimmed);
  }
  return members.length > 0 ? members.join(",") : undefined;
}
