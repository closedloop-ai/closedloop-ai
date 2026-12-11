import { isRecord } from "@repo/lib/harness/type-guards";
import { DOCS_MATCH_FIELD_LABEL } from "./docs-help-labels";
import type {
  DocsHelpNavGroup,
  DocsHelpNavPage,
  DocsHelpPage,
  DocsHelpSearchHit,
} from "./docs-help-payload";

function isRenderableText(value: unknown): value is string {
  return typeof value === "string";
}

function isOptionalText(value: unknown): boolean {
  return value === undefined || isRenderableText(value);
}

function isNavPageShaped(value: unknown): value is DocsHelpNavPage {
  return (
    isRecord(value) &&
    isRenderableText(value.path) &&
    isRenderableText(value.title) &&
    isOptionalText(value.group)
  );
}

function isNavGroupShaped(value: unknown): value is DocsHelpNavGroup {
  return (
    isRecord(value) &&
    isRenderableText(value.group) &&
    Array.isArray(value.pages) &&
    value.pages.every(isNavPageShaped)
  );
}

export type DocsHelpNavRead = {
  readonly groups: readonly DocsHelpNavGroup[];
  readonly refusedGroups: number;
  readonly treeUnreadable: boolean;
};

export function readNavGroups(
  navGroups: readonly DocsHelpNavGroup[]
): DocsHelpNavRead {
  if (!Array.isArray(navGroups)) {
    return { groups: [], refusedGroups: 0, treeUnreadable: true };
  }
  const groups = navGroups.filter(isNavGroupShaped);
  return {
    groups,
    refusedGroups: navGroups.length - groups.length,
    treeUnreadable: false,
  };
}

export function firstNavigablePath(
  navGroups: readonly DocsHelpNavGroup[]
): string | null {
  for (const group of readNavGroups(navGroups).groups) {
    const first = group.pages[0];
    if (first !== undefined) {
      return first.path;
    }
  }
  return null;
}

export function readSearchHits(
  hits: readonly DocsHelpSearchHit[]
): DocsHelpSearchHit[] {
  if (isSearchHitsUnreadable(hits)) {
    return [];
  }
  return hits.filter(
    (hit) =>
      isRecord(hit) &&
      isRenderableText(hit.path) &&
      isRenderableText(hit.title) &&
      isOptionalText(hit.headingSlug) &&
      isOptionalText(hit.excerpt) &&
      typeof hit.matchField === "string" &&
      hit.matchField in DOCS_MATCH_FIELD_LABEL
  );
}

export function readReaderPage(page: DocsHelpPage): DocsHelpPage | null {
  if (
    !(
      isRecord(page) &&
      isRenderableText(page.path) &&
      isRenderableText(page.title) &&
      isOptionalText(page.description) &&
      isRenderableText(page.body) &&
      isOptionalText(page.renderBody)
    )
  ) {
    return null;
  }
  return page;
}

export function isSearchHitsUnreadable(
  hits: readonly DocsHelpSearchHit[]
): boolean {
  return !Array.isArray(hits);
}
