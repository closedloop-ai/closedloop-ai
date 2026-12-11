import {
  decodeComponentHashKey,
  decodeComponentSlug,
} from "@repo/api/src/types/agent-component-analytics";
import { portableDefinitionPath } from "./portable-definition-path";

export const CONTENT_HASH_CRUMB_FALLBACK = "Agent";

export function agentBreadcrumbLabel(
  slug: string,
  resolvedName?: string | null
): string {
  const trimmedName = resolvedName?.trim();
  if (trimmedName) {
    return trimmedName;
  }
  const normalized = normalizeAgentSlug(slug);
  if (isContentHashSlug(normalized)) {
    return CONTENT_HASH_CRUMB_FALLBACK;
  }
  return decodeComponentSlug(normalized)?.key ?? normalized;
}

export function detailHeaderSubtitle(args: {
  name: string;
  path: string;
  slug: string;
}): string | null {
  const name = args.name.trim();
  const path = portableDefinitionPath(args.path);
  if (path && !equalsNameFold(path, name)) {
    return path;
  }
  if (isContentHashSlug(args.slug)) {
    return null;
  }
  const key = decodeComponentSlug(args.slug)?.key.trim() ?? "";
  if (key && !equalsNameFold(key, name)) {
    return key;
  }
  return null;
}

function equalsNameFold(candidate: string, name: string): boolean {
  return candidate.toLowerCase() === name.toLowerCase();
}

export function normalizeAgentSlug(slug: string): string {
  if (slug.includes("::") || !slug.includes("%")) {
    return slug;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    return slug;
  }
  return decoded.includes("::") ? decoded : slug;
}

function isContentHashSlug(slug: string): boolean {
  return Boolean(decodeComponentHashKey(normalizeAgentSlug(slug))?.fingerprint);
}
