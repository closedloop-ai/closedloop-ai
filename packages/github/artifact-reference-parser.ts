import { ARTIFACT_SLUG_PREFIXES } from "@repo/api/src/types/artifact-slug-prefixes";
import {
  DocumentType,
  LEGACY_TYPE_ROUTE_PREFIXES,
  TYPE_ROUTE_PREFIX,
} from "@repo/api/src/types/document";
import {
  SLUG_PREFIX_ALIASES,
  type SlugPrefix,
} from "@repo/api/src/types/slug-prefix";

export const MatchType = {
  Slug: "slug",
  Url: "url",
} as const;
export type MatchType = (typeof MatchType)[keyof typeof MatchType];

export const MatchSource = {
  Title: "title",
  Body: "body",
} as const;
export type MatchSource = (typeof MatchSource)[keyof typeof MatchSource];

export type ArtifactReference = {
  slug: string;
  prefix: SlugPrefix;
  docType: DocumentType;
  matchType: MatchType;
  source: MatchSource;
};

type PrefixConfig = {
  prefix: SlugPrefix;
  docType: DocumentType;
  routePath: string;
  routePaths: readonly string[];
  matchPrefixes: readonly SlugPrefix[];
  slugPattern: RegExp;
};

const TRAILING_SLASH_PATTERN = /\/+$/;

function escapeForRegex(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

const PARSABLE_DOC_TYPES: ReadonlySet<DocumentType> = new Set([
  DocumentType.ImplementationPlan,
  DocumentType.Feature,
]);

function alternation(values: readonly string[]): string {
  const escaped = [...new Set(values)]
    .sort((a, b) => b.length - a.length)
    .map(escapeForRegex);
  return escaped.join("|");
}

function buildPrefixConfigs(): PrefixConfig[] {
  const configs: PrefixConfig[] = [];
  for (const [docType, prefix] of Object.entries(ARTIFACT_SLUG_PREFIXES) as [
    DocumentType,
    SlugPrefix,
  ][]) {
    if (!PARSABLE_DOC_TYPES.has(docType)) {
      continue;
    }
    const routePath = TYPE_ROUTE_PREFIX[docType];
    if (!routePath) {
      continue;
    }
    const matchPrefixes: SlugPrefix[] = [
      prefix,
      ...(SLUG_PREFIX_ALIASES[prefix] ?? []),
    ];
    const routePaths: string[] = [
      routePath,
      ...(LEGACY_TYPE_ROUTE_PREFIXES[docType] ?? []),
    ];
    configs.push({
      prefix,
      docType,
      routePath,
      routePaths,
      matchPrefixes,
      slugPattern: new RegExp(
        String.raw`\b(${alternation(matchPrefixes)})-(\d+)\b`,
        "gi"
      ),
    });
  }
  return configs;
}

const PREFIX_CONFIGS: PrefixConfig[] = buildPrefixConfigs();

function buildUrlPattern(baseUrl: string, config: PrefixConfig): RegExp {
  const escapedBase = escapeForRegex(baseUrl);
  return new RegExp(
    String.raw`${escapedBase}/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?/)?(?:${alternation(
      config.routePaths
    )})/(${alternation(config.matchPrefixes)})-(\d+)\b`,
    "gi"
  );
}

function toSlugPrefix(rawPrefix: string): SlugPrefix {
  return rawPrefix.toUpperCase() as SlugPrefix;
}

function pushRef(
  results: ArtifactReference[],
  seen: Set<string>,
  ref: ArtifactReference
): void {
  const normalizedSlug = ref.slug.toUpperCase();
  if (seen.has(normalizedSlug)) {
    return;
  }
  seen.add(normalizedSlug);
  results.push(ref);
}

function extractFromText(
  text: string,
  source: MatchSource,
  appBaseUrl: string | undefined
): ArtifactReference[] {
  const seen = new Set<string>();
  const results: ArtifactReference[] = [];

  if (appBaseUrl) {
    for (const config of PREFIX_CONFIGS) {
      const urlPattern = buildUrlPattern(appBaseUrl, config);
      for (const match of text.matchAll(urlPattern)) {
        const matchedPrefix = toSlugPrefix(match[1]);
        pushRef(results, seen, {
          slug: `${matchedPrefix}-${match[2]}`,
          prefix: matchedPrefix,
          docType: config.docType,
          matchType: MatchType.Url,
          source,
        });
      }
    }
  }

  for (const config of PREFIX_CONFIGS) {
    for (const match of text.matchAll(config.slugPattern)) {
      const matchedPrefix = toSlugPrefix(match[1]);
      pushRef(results, seen, {
        slug: `${matchedPrefix}-${match[2]}`,
        prefix: matchedPrefix,
        docType: config.docType,
        matchType: MatchType.Slug,
        source,
      });
    }
  }

  return results;
}

/**
 * Parse artifact references from a PR title and body.
 * Returns an ordered array with title matches first, then body matches.
 *
 * @param title - PR title text
 * @param body - PR body/description text (may be null)
 * @param appBaseUrl - Optional app base URL for URL pattern matching (NEXT_PUBLIC_APP_URL)
 */
export function parseArtifactReferences(
  title: string | null | undefined,
  body: string | null | undefined,
  appBaseUrl?: string
): ArtifactReference[] {
  const seen = new Set<string>();
  const results: ArtifactReference[] = [];

  const normalizedBaseUrl = appBaseUrl?.replace(TRAILING_SLASH_PATTERN, "");

  if (title) {
    for (const ref of extractFromText(
      title,
      MatchSource.Title,
      normalizedBaseUrl
    )) {
      pushRef(results, seen, ref);
    }
  }

  if (body) {
    for (const ref of extractFromText(
      body,
      MatchSource.Body,
      normalizedBaseUrl
    )) {
      pushRef(results, seen, ref);
    }
  }

  return results;
}
