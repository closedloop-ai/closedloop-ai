import { randomBytes } from "node:crypto";
import {
  resolveVersionFingerprint,
  routableComponentHashKey,
  routableComponentSlug,
} from "@repo/api/src/types/agent-component-analytics";

export function uuidV7(): string {
  const bytes = randomBytes(16);
  let timestamp = Date.now();
  for (let i = 5; i >= 0; i--) {
    bytes[i] = timestamp % 256;
    timestamp = Math.floor(timestamp / 256);
  }
  // biome-ignore lint/suspicious/noBitwiseOperators: UUID v7 version/variant bits require bitwise ops (RFC 9562)
  bytes[6] = 0x70 | (bytes[6] & 0x0f);
  // biome-ignore lint/suspicious/noBitwiseOperators: UUID v7 version/variant bits require bitwise ops (RFC 9562)
  bytes[8] = 0x80 | (bytes[8] & 0x3f);
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function branchSearchBody(
  repositoryFullName: string,
  baseBranch: string | null
): string | null {
  const parts = [repositoryFullName, baseBranch].filter(
    (p): p is string => p !== null && p.length > 0
  );
  return parts.length > 0 ? parts.join(" ") : null;
}

export function backfillAgentComponentSlug(
  componentKind: string,
  componentKey: string | null,
  name: string | null,
  contentHash: string | null
): string | null {
  const fingerprint = resolveVersionFingerprint(contentHash);
  if (fingerprint) {
    return routableComponentHashKey(
      componentKind,
      fingerprint,
      componentKey,
      name
    );
  }
  return routableComponentSlug(componentKind, componentKey, name);
}
