import {
  ClaudeCodeOtelAttributeKey,
  eventTimeMsFrom,
  isoFromEpochMs,
  readBoolean,
  readHttpStatusCode,
  readOptionalCount,
  readString,
  withoutUndefinedValues,
} from "./claude-code-otel-attributes.js";
import { ClaudeCodeAttributionAttributeKey } from "./claude-code-otel-attribution.js";
import { eventCorrelationFrom } from "./claude-code-otel-event-correlation.js";
import {
  type ClaudeCodeOtelSideTableSignal,
  ClaudeCodeOtelSignalType,
  type ClaudeCodePluginLifecycle,
} from "./claude-code-otel-signal-contract.js";

export function mcpServerConnectionSignalFrom(
  attributes: Record<string, unknown>,
  record: Record<string, unknown>
): ClaudeCodeOtelSideTableSignal | null {
  const sessionId = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.SessionId
  );
  const observedAt = isoFromEpochMs(eventTimeMsFrom(attributes, record));
  const status = readString(attributes, ClaudeCodeOtelAttributeKey.Status);
  if (!(sessionId && observedAt && status)) {
    return null;
  }
  const durationMs = readOptionalCount(
    attributes,
    ClaudeCodeOtelAttributeKey.DurationMs
  );
  const isPlugin = readBoolean(attributes, ClaudeCodeOtelAttributeKey.IsPlugin);
  if (durationMs === null || isPlugin === null) {
    return null;
  }
  return withoutUndefinedValues({
    type: ClaudeCodeOtelSignalType.McpServerConnection,
    sessionId,
    observedAt,
    status,
    transportType: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.TransportType
    ),
    serverScope: readString(attributes, ClaudeCodeOtelAttributeKey.ServerScope),
    durationMs,
    errorCode: readString(attributes, ClaudeCodeOtelAttributeKey.ErrorCode),
    isPlugin,
    pluginIdHash: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.PluginIdHash
    ),
    ...eventCorrelationFrom(attributes),
  });
}

export function authEventSignalFrom(
  attributes: Record<string, unknown>,
  record: Record<string, unknown>
): ClaudeCodeOtelSideTableSignal | null {
  const sessionId = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.SessionId
  );
  const observedAt = isoFromEpochMs(eventTimeMsFrom(attributes, record));
  const action = readString(attributes, ClaudeCodeOtelAttributeKey.Action);
  if (!(sessionId && observedAt && action)) {
    return null;
  }
  const success = readBoolean(attributes, ClaudeCodeOtelAttributeKey.Success);
  const statusCode = readHttpStatusCode(
    attributes,
    ClaudeCodeOtelAttributeKey.StatusCode
  );
  if (success === null || statusCode === null) {
    return null;
  }
  return withoutUndefinedValues({
    type: ClaudeCodeOtelSignalType.AuthEvent,
    sessionId,
    observedAt,
    action,
    success,
    authMethod: readString(attributes, ClaudeCodeOtelAttributeKey.AuthMethod),
    errorCategory: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.ErrorCategory
    ),
    statusCode,
    ...eventCorrelationFrom(attributes),
  });
}

export function pluginEventSignalFrom(
  lifecycle: ClaudeCodePluginLifecycle,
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
  const marketplaceIsOfficial = readBoolean(
    attributes,
    ClaudeCodeOtelAttributeKey.MarketplaceIsOfficial
  );
  if (marketplaceIsOfficial === null) {
    return null;
  }
  return withoutUndefinedValues({
    type: ClaudeCodeOtelSignalType.PluginEvent,
    sessionId,
    observedAt,
    lifecycle,
    pluginName: readString(
      attributes,
      ClaudeCodeAttributionAttributeKey.PluginName
    ),
    pluginVersion: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.PluginVersion
    ),
    marketplaceName: readString(
      attributes,
      ClaudeCodeAttributionAttributeKey.MarketplaceName
    ),
    marketplaceIsOfficial,
    installTrigger: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.InstallTrigger
    ),
    ...eventCorrelationFrom(attributes),
  });
}
