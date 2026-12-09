export type TokenTrendPoint = {
  sessionId: string;
  sessionStartedAt: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCostUsd: number;
  runtimeMs: number | null;
  componentInvocations: number;
  componentErrorCount: number;
};

export type TokenTrendResponse = {
  slug: string;
  points: TokenTrendPoint[];
  models: string[];
  appliedWindow?: TokenTrendWindowRange;
  truncated?: boolean;
  nextCursor?: string;
};

export type TokenTrendWindowRange = {
  since: string;
  until?: string;
};

export function normalizeComponentKey(
  componentKey: string | null | undefined,
  name?: string | null
): string {
  return (componentKey ?? name ?? "").toLowerCase().trim();
}

export function encodeComponentSlug(
  kind: string,
  componentKey: string | null | undefined,
  name?: string | null
): string {
  return `${kind}::${normalizeComponentKey(componentKey, name)}`;
}

export function decodeComponentSlug(
  slug: string
): { kind: string; key: string } | null {
  const sep = slug.indexOf("::");
  if (sep === -1) {
    return null;
  }
  return { kind: slug.slice(0, sep), key: slug.slice(sep + 2) };
}

export function routableComponentSlug(
  kind: string,
  componentKey: string | null | undefined,
  name?: string | null
): string | null {
  if (normalizeComponentKey(componentKey, name) === "") {
    return null;
  }
  return encodeComponentSlug(kind, componentKey, name);
}

export function resolveVersionFingerprint(
  contentHash: string | null | undefined,
  definitionHash?: string | null
): string | null {
  return definitionHash ?? contentHash ?? null;
}

const CONTENT_HASH_KEY_RE = /^[0-9a-f]{64}$/;

export function routableComponentHashKey(
  kind: string,
  fingerprint: string | null | undefined,
  componentKey: string | null | undefined,
  name?: string | null
): string {
  if (fingerprint) {
    return `${kind}::${fingerprint}`;
  }
  return encodeComponentSlug(kind, componentKey, name);
}

export function decodeComponentHashKey(key: string): {
  kind: string;
  fingerprint: string | null;
  key: string | null;
} | null {
  const decoded = decodeComponentSlug(key);
  if (!decoded) {
    return null;
  }
  if (CONTENT_HASH_KEY_RE.test(decoded.key)) {
    return { kind: decoded.kind, fingerprint: decoded.key, key: null };
  }
  return { kind: decoded.kind, fingerprint: null, key: decoded.key };
}

export function fingerprintIdentityKey(
  slug: string,
  fingerprint: string | null
): string {
  return fingerprint ? `${slug}@${fingerprint}` : slug;
}

export function shortFingerprint(fingerprint: string | null): string | null {
  return fingerprint ? fingerprint.slice(0, 8) : null;
}

export function usageVersionIdentityKey(
  slug: string,
  componentVersionHash: string | null | undefined,
  definitionHash?: string | null
): string {
  return fingerprintIdentityKey(
    slug,
    resolveVersionFingerprint(componentVersionHash, definitionHash)
  );
}

export function decodeFingerprintIdentityKey(id: string): {
  kind: string;
  key: string;
  fingerprint: string;
} | null {
  const decoded = decodeComponentSlug(id);
  if (!decoded) {
    return null;
  }
  const at = decoded.key.lastIndexOf("@");
  if (at <= 0) {
    return null;
  }
  const fingerprint = decoded.key.slice(at + 1);
  if (!CONTENT_HASH_KEY_RE.test(fingerprint)) {
    return null;
  }
  return {
    kind: decoded.kind,
    key: decoded.key.slice(0, at),
    fingerprint,
  };
}
