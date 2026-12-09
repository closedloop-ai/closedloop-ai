import { usageScopeHashForContent } from "@repo/api/src/agent-component-usage-scope";
import { computeDefinitionHash } from "@repo/api/src/definition-fingerprint";
import type { AgentComponentInvocationSyncItem } from "@repo/api/src/types/agent-component-invocation";
import { REDACTION_MARKER_PREFIX, redactSecrets } from "./redact-secrets";

export function redactInvocationDefinitionContent(
  item: AgentComponentInvocationSyncItem
): AgentComponentInvocationSyncItem {
  if (item.definitionContent === undefined) {
    return item;
  }
  const definitionContent = redactSecrets(item.definitionContent);
  if (definitionContent === item.definitionContent) {
    return item;
  }
  const fingerprint = computeDefinitionHash({
    body: definitionContent,
    kind: item.kind,
  });
  return {
    ...item,
    definitionContent,
    ...(item.definitionHash === undefined
      ? {}
      : { definitionHash: fingerprint.definitionHash }),
    ...(item.normalizerContractVersion === undefined
      ? {}
      : { normalizerContractVersion: fingerprint.normalizerContractVersion }),
  };
}

export function carriesRedactionMarker(content: string): boolean {
  return content.includes(REDACTION_MARKER_PREFIX);
}

export function redactDefinitionBody(
  content: string,
  componentKind: string
): RedactedDefinitionBody {
  const redacted = redactSecrets(content);
  const usageScopeHash =
    redacted === content
      ? null
      : usageScopeHashForContent(content, componentKind);
  return usageScopeHash
    ? { content: redacted, usageScopeHash }
    : { content: redacted };
}

export type RedactedDefinitionBody = {
  content: string;
  usageScopeHash?: string;
};
