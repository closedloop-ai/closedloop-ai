export const SlugPrefix = {
  Project: "PRO",
  Prd: "PRD",
  Plan: "PLN",
  Feature: "FEA",
  Issue: "ISS",
  Session: "SES",
  Workflow: "WRK",
  Doc: "DOC",
} as const;
export type SlugPrefix = (typeof SlugPrefix)[keyof typeof SlugPrefix];

export const SLUG_PREFIX_ALIASES: Readonly<
  Partial<Record<SlugPrefix, readonly SlugPrefix[]>>
> = {
  [SlugPrefix.Issue]: [SlugPrefix.Feature],
  [SlugPrefix.Feature]: [SlugPrefix.Issue],
};

export const SLUG_COUNTER_KEY: Readonly<
  Partial<Record<SlugPrefix, SlugPrefix>>
> = {
  [SlugPrefix.Issue]: SlugPrefix.Feature,
};

const TYPED_SLUG = /^([A-Z]+)-(\d+)$/i;

export function expandSlugAliases(slug: string): string[] {
  const match = TYPED_SLUG.exec(slug);
  if (!match) {
    return [slug];
  }
  const [, rawPrefix, digits] = match;
  const canonical = rawPrefix.toUpperCase() as SlugPrefix;
  const aliases = SLUG_PREFIX_ALIASES[canonical];
  if (!aliases) {
    return [slug];
  }
  const preserveCase = (prefix: string): string =>
    rawPrefix === rawPrefix.toLowerCase() ? prefix.toLowerCase() : prefix;
  return [slug, ...aliases.map((alias) => `${preserveCase(alias)}-${digits}`)];
}

export const SLUG_LOOKUP_PREFIXES: readonly SlugPrefix[] = [
  SlugPrefix.Project,
  SlugPrefix.Prd,
  SlugPrefix.Plan,
  SlugPrefix.Feature,
  SlugPrefix.Issue,
  SlugPrefix.Doc,
];

export const REFERENCEABLE_SLUG_PREFIXES: readonly SlugPrefix[] = [
  SlugPrefix.Prd,
  SlugPrefix.Feature,
  SlugPrefix.Issue,
  SlugPrefix.Plan,
  SlugPrefix.Project,
  SlugPrefix.Workflow,
  SlugPrefix.Session,
];

export function buildSlugPrefixAlternation(): string {
  return [...new Set(REFERENCEABLE_SLUG_PREFIXES)]
    .sort((a, b) => b.length - a.length)
    .join("|");
}
