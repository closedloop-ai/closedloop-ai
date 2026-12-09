import { ARTIFACT_SLUG_PREFIXES } from "./artifact-slug-prefixes.ts";
import type { DocumentType } from "./document.ts";
import { SLUG_PREFIX_ALIASES, type SlugPrefix } from "./slug-prefix.ts";

const DOCUMENT_TYPE_BY_SLUG_PREFIX: Partial<Record<SlugPrefix, DocumentType>> =
  (() => {
    const byPrefix: Partial<Record<SlugPrefix, DocumentType>> =
      Object.fromEntries(
        Object.entries(ARTIFACT_SLUG_PREFIXES).map(([documentType, prefix]) => [
          prefix,
          documentType as DocumentType,
        ])
      );
    for (const [canonical, aliases] of Object.entries(SLUG_PREFIX_ALIASES)) {
      const documentType = byPrefix[canonical as SlugPrefix];
      if (!documentType) {
        continue;
      }
      for (const alias of aliases ?? []) {
        byPrefix[alias] = documentType;
      }
    }
    return byPrefix;
  })();

const TYPED_SLUG_PREFIX = /^([A-Za-z]+)-(\d+)$/;

export function parseTypedArtifactSlug(slug: string | null | undefined): {
  documentType: DocumentType;
  canonicalSlug: string;
  identitySlug: string;
} | null {
  if (!slug) {
    return null;
  }
  const match = TYPED_SLUG_PREFIX.exec(slug);
  if (!match) {
    return null;
  }
  const prefix = match[1].toUpperCase() as SlugPrefix;
  const documentType = DOCUMENT_TYPE_BY_SLUG_PREFIX[prefix];
  if (!documentType) {
    return null;
  }
  const digits = match[2];
  const identityPrefix = ARTIFACT_SLUG_PREFIXES[documentType] ?? prefix;
  return {
    documentType,
    canonicalSlug: `${prefix}-${digits}`,
    identitySlug: `${identityPrefix}-${digits}`,
  };
}
