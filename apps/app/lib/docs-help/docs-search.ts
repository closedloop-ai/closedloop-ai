import {
  DocsHelpMatchField,
  type DocsHelpPage,
  type DocsHelpSearchHit,
} from "@repo/app/help/lib/docs-help-payload";

const EXCERPT_CHARS = 140;
const HEADING_SCORE = 3;
const TITLE_SCORE = 2;
const BODY_SCORE = 1;
const GROUP_SCORE = 0.5;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const TOKEN_SPLIT_RE = /[^a-z0-9]+/;

export function searchDocsCorpus(
  pages: readonly DocsHelpPage[],
  query: string,
  limit?: number
): DocsHelpSearchHit[] {
  const terms = tokenize(query);
  if (terms.length === 0) {
    return [];
  }
  const hits: DocsHelpSearchHit[] = [];
  for (const page of pages) {
    const hit = scorePage(page, terms);
    if (hit !== null) {
      hits.push(hit);
    }
  }
  hits.sort(
    (left, right) =>
      right.score - left.score || left.title.localeCompare(right.title)
  );
  return hits.slice(0, clampLimit(limit));
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(TOKEN_SPLIT_RE)
    .filter((token) => token.length > 0);
}

function clampLimit(limit: number | undefined): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) {
    return DEFAULT_LIMIT;
  }
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

type TermPlacement = {
  readonly inHeading: string | undefined;
  readonly inTitle: boolean;
  readonly inBody: boolean;
  readonly inGroup: boolean;
};

function placeTerm(page: DocsHelpPage, term: string): TermPlacement | null {
  const heading = page.headings.find((item) =>
    item.text.toLowerCase().includes(term)
  );
  const inTitle = page.title.toLowerCase().includes(term);
  const inBody = page.body.toLowerCase().includes(term);
  const inGroup = (page.group ?? "").toLowerCase().includes(term);
  if (heading === undefined && !(inTitle || inBody || inGroup)) {
    return null;
  }
  return { inBody, inGroup, inHeading: heading?.slug, inTitle };
}

function scorePage(
  page: DocsHelpPage,
  terms: readonly string[]
): DocsHelpSearchHit | null {
  let headingSlug: string | undefined;
  let inTitle = false;
  let inBody = false;
  for (const term of terms) {
    const placement = placeTerm(page, term);
    if (placement === null) {
      return null;
    }
    headingSlug ??= placement.inHeading;
    inTitle ||= placement.inTitle;
    inBody ||= placement.inBody;
  }
  const bodyIndex = inBody
    ? page.body.toLowerCase().indexOf(terms[0] ?? "")
    : -1;
  return {
    excerpt:
      bodyIndex >= 0
        ? page.body.slice(bodyIndex, bodyIndex + EXCERPT_CHARS)
        : page.body.slice(0, EXCERPT_CHARS),
    matchField: matchFieldOf(headingSlug !== undefined, inTitle, inBody),
    path: page.path,
    score: scoreOf(headingSlug !== undefined, inTitle, inBody),
    title: page.title,
    ...(headingSlug === undefined ? {} : { headingSlug }),
    ...(page.group === undefined ? {} : { group: page.group }),
  };
}

function matchFieldOf(
  inHeading: boolean,
  inTitle: boolean,
  inBody: boolean
): DocsHelpMatchField {
  if (inHeading) {
    return DocsHelpMatchField.Heading;
  }
  if (inTitle) {
    return DocsHelpMatchField.Title;
  }
  if (inBody) {
    return DocsHelpMatchField.Body;
  }
  return DocsHelpMatchField.Group;
}

function scoreOf(
  inHeading: boolean,
  inTitle: boolean,
  inBody: boolean
): number {
  if (inHeading) {
    return HEADING_SCORE;
  }
  if (inTitle) {
    return TITLE_SCORE;
  }
  if (inBody) {
    return BODY_SCORE;
  }
  return GROUP_SCORE;
}
