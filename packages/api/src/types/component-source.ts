import { normalizeComponentKey } from "./agent-component-analytics.ts";
import { ComponentScope } from "./component-scope.ts";

export const ComponentSourceToken = {
  Organic: "organic",
  Unknown: "unknown",
} as const;
export type ComponentSourceToken =
  (typeof ComponentSourceToken)[keyof typeof ComponentSourceToken];

export const ComponentSourceKind = {
  Pack: "pack",
  Repository: "repository",
  Organic: "organic",
  Unknown: "unknown",
} as const;
export type ComponentSourceKind =
  (typeof ComponentSourceKind)[keyof typeof ComponentSourceKind];

export type DerivedComponentSource = {
  value: string;
  kind: ComponentSourceKind;
};

/**
 * ISS-6232 (review): the longest provenance string this derivation will emit.
 *
 * `packId`/`sourceUrl` are unbounded at the desktop sync schema, and the derived
 * value is copied onto EVERY retained revision of a component (up to
 * `SYNCED_COMPONENT_VARIANTS_MAX`), so an unbounded field is a multi-megabyte
 * amplification in a single detail response. A value longer than this is not a
 * plausible pack id or remote — it is corrupt input — so it is treated as ABSENT
 * rather than truncated: a truncated id is a plausible-but-wrong answer, which
 * is exactly what this module exists to stop emitting.
 */
export const MAX_COMPONENT_SOURCE_LENGTH = 256;

export type ComponentSourceProvenance = {
  packId?: string | null;
  sourceUrl?: string | null;
  scope?: string | null;
  projectPath?: string | null;
  installPath?: string | null;
  identityKeys?: readonly (string | null | undefined)[];
};

export function deriveComponentSource(
  provenance: ComponentSourceProvenance
): string {
  return classifyComponentSource(provenance).value;
}

export function classifyComponentSource(
  provenance: ComponentSourceProvenance
): DerivedComponentSource {
  const packId = boundedOrNull(provenance.packId);
  const packEcho =
    packId != null && isIdentityEcho(packId, provenance.identityKeys);
  if (packId && !packEcho) {
    return { value: packId, kind: ComponentSourceKind.Pack };
  }
  const sourceUrl = boundedOrNull(provenance.sourceUrl);
  if (sourceUrl) {
    return {
      value: stripUrlUserinfo(sourceUrl),
      kind: ComponentSourceKind.Repository,
    };
  }
  if (packEcho || isPluginVendored(provenance)) {
    return {
      value: ComponentSourceToken.Unknown,
      kind: ComponentSourceKind.Unknown,
    };
  }
  if (hasLocalDefinitionEvidence(provenance)) {
    return {
      value: ComponentSourceToken.Organic,
      kind: ComponentSourceKind.Organic,
    };
  }
  return {
    value: ComponentSourceToken.Unknown,
    kind: ComponentSourceKind.Unknown,
  };
}

export function resolveComponentSource(
  stored: string | null | undefined,
  provenance: ComponentSourceProvenance
): { value: string; kind?: ComponentSourceKind } {
  const persisted = boundedOrNull(stored);
  if (persisted) {
    return { value: persisted };
  }
  return classifyComponentSource(provenance);
}

export function unionComponentSourceProvenance(
  rows: readonly ComponentSourceProvenance[],
  identityKeys: readonly (string | null | undefined)[]
): ComponentSourceProvenance {
  const foldedKeys = unionIdentityKeys(rows, identityKeys);
  return {
    packId: firstUsablePackId(rows, foldedKeys),
    sourceUrl: firstNonEmpty(rows, (row) => row.sourceUrl),
    scope: firstNonEmpty(rows, (row) => row.scope),
    projectPath: firstNonEmpty(rows, (row) => row.projectPath),
    installPath: firstNonEmpty(rows, (row) => row.installPath),
    identityKeys: foldedKeys,
  };
}

export function stripUrlUserinfo(url: string): string {
  return url
    .replace(SCHEME_URL_USERINFO_RE, "$1")
    .replace(SCP_REMOTE_USERINFO_RE, "$1");
}

const SCHEME_URL_USERINFO_RE = /^(\s*[a-z][a-z\d+.-]*:\/\/)[^/?#]*@/i;

const SCP_REMOTE_USERINFO_RE = /^(\s*)[^/\s:@]*:[^/\s]*?@(?=[^/:@\s]+:)/;

function trimmedOrNull(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 ? trimmed : null;
}

function boundedOrNull(value: string | null | undefined): string | null {
  const trimmed = trimmedOrNull(value);
  if (trimmed == null || trimmed.length > MAX_COMPONENT_SOURCE_LENGTH) {
    return null;
  }
  return trimmed;
}

function isIdentityEcho(
  packId: string,
  identityKeys: readonly (string | null | undefined)[] | undefined
): boolean {
  const normalizedPack = normalizeComponentKey(packId);
  if (normalizedPack.length === 0) {
    return false;
  }
  return (identityKeys ?? []).some((identityKey) => {
    const key = normalizeComponentKey(identityKey);
    return key.length > 0 && key === normalizedPack;
  });
}

function isPluginVendored(provenance: ComponentSourceProvenance): boolean {
  return trimmedOrNull(provenance.scope) === ComponentScope.Plugin;
}

function hasLocalDefinitionEvidence(
  provenance: ComponentSourceProvenance
): boolean {
  return Boolean(
    boundedOrNull(provenance.installPath) ||
      boundedOrNull(provenance.scope) ||
      boundedOrNull(provenance.projectPath)
  );
}

function firstNonEmpty(
  rows: readonly ComponentSourceProvenance[],
  pick: (row: ComponentSourceProvenance) => string | null | undefined
): string | null {
  for (const row of rows) {
    const value = boundedOrNull(pick(row));
    if (value) {
      return value;
    }
  }
  return null;
}

function unionIdentityKeys(
  rows: readonly ComponentSourceProvenance[],
  identityKeys: readonly (string | null | undefined)[]
): readonly (string | null | undefined)[] {
  const keys = new Set<string>();
  for (const key of identityKeys) {
    keys.add(normalizeComponentKey(key));
  }
  for (const row of rows) {
    for (const key of row.identityKeys ?? []) {
      keys.add(normalizeComponentKey(key));
    }
  }
  keys.delete("");
  return [...keys];
}

function firstUsablePackId(
  rows: readonly ComponentSourceProvenance[],
  identityKeys: readonly (string | null | undefined)[]
): string | null {
  let echoed: string | null = null;
  for (const row of rows) {
    const packId = boundedOrNull(row.packId);
    if (!packId) {
      continue;
    }
    if (!isIdentityEcho(packId, identityKeys)) {
      return packId;
    }
    echoed ??= packId;
  }
  return echoed;
}
