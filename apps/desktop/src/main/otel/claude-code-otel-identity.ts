import {
  ClaudeCodeOtelAttributeKey,
  readString,
  withoutUndefinedValues,
} from "./claude-code-otel-attributes.js";
import {
  type ClaudeCodeOtelSideTableSignal,
  ClaudeCodeOtelSignalType,
  type ClaudeCodeSessionIdentitySignal,
} from "./claude-code-otel-signal-contract.js";

export function sessionIdentitySignalFrom(
  attributes: Record<string, unknown>,
  observedAt: string
): ClaudeCodeSessionIdentitySignal | null {
  const sessionId = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.SessionId
  );
  if (sessionId === undefined) {
    return null;
  }
  const identity = withoutUndefinedValues({
    organizationId: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.OrganizationId
    ),
    userAccountUuid: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.UserAccountUuid
    ),
    userAccountId: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.UserAccountId
    ),
    identitySource: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.IdentitySource
    ),
    terminalType: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.TerminalType
    ),
    appVersion: readString(attributes, ClaudeCodeOtelAttributeKey.AppVersion),
    appEntrypoint: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.AppEntrypoint
    ),
  });
  if (Object.keys(identity).length === 0) {
    return null;
  }
  return {
    type: ClaudeCodeOtelSignalType.SessionIdentity,
    sessionId,
    observedAt,
    ...identity,
  };
}

export function mergeSessionIdentity(
  existing: ClaudeCodeSessionIdentitySignal,
  incoming: ClaudeCodeSessionIdentitySignal
): ClaudeCodeSessionIdentitySignal {
  return withoutUndefinedValues({
    ...withoutUndefinedValues(incoming),
    ...withoutUndefinedValues(existing),
    observedAt:
      incoming.observedAt < existing.observedAt
        ? incoming.observedAt
        : existing.observedAt,
  });
}

export function isSessionIdentitySignal(
  signal: ClaudeCodeOtelSideTableSignal
): signal is ClaudeCodeSessionIdentitySignal {
  return signal.type === ClaudeCodeOtelSignalType.SessionIdentity;
}
