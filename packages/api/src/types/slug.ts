import { SlugPrefix } from "./slug-prefix.ts";

const TYPED_SLUG_PREFIX_ACCEPTED: Readonly<Record<SlugPrefix, boolean>> = {
  [SlugPrefix.Project]: true,
  [SlugPrefix.Prd]: true,
  [SlugPrefix.Plan]: true,
  [SlugPrefix.Feature]: true,
  [SlugPrefix.Issue]: true,
  [SlugPrefix.Workflow]: true,
  [SlugPrefix.Doc]: true,
  [SlugPrefix.Session]: false,
};

export const TYPED_SLUG_PREFIXES: readonly SlugPrefix[] = Object.values(
  SlugPrefix
).filter((prefix) => TYPED_SLUG_PREFIX_ACCEPTED[prefix]);

export const TYPED_SLUG_PATTERN = new RegExp(
  String.raw`^(${TYPED_SLUG_PREFIXES.join("|")})-\d+$`
);

export function isDisplayableSlug(slug: string | null | undefined): boolean {
  if (!slug) {
    return false;
  }
  return TYPED_SLUG_PATTERN.test(slug);
}
