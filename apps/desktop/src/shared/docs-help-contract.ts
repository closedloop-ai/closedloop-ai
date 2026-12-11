export const DOCS_HELP_VIEW_ONLINE_LABEL = "View online";

export const DEFAULT_DOCS_SITE_URL = "https://closedloop.ai/docs";

export const DocsHelpIpcChannel = {
  Search: "desktop:docs-help:search",
  GetPage: "desktop:docs-help:get-page",
  Status: "desktop:docs-help:status",
  Nav: "desktop:docs-help:nav",
} as const;

export type DocsHelpIpcChannel =
  (typeof DocsHelpIpcChannel)[keyof typeof DocsHelpIpcChannel];

export type DocsHelpHeading = {
  level: number;
  text: string;
  slug: string;
};

export type DocsHelpPage = {
  path: string;
  title: string;
  description?: string;
  group?: string;
  headings: readonly DocsHelpHeading[];
  body: string;
  renderBody?: string;
};

export const DocsHelpMatchField = {
  Title: "title",
  Heading: "heading",
  Body: "body",
  Group: "group",
} as const;

export type DocsHelpMatchField =
  (typeof DocsHelpMatchField)[keyof typeof DocsHelpMatchField];

export type DocsHelpSearchHit = {
  path: string;
  title: string;
  group?: string;
  matchField: DocsHelpMatchField;
  score: number;
  excerpt: string;
  headingSlug?: string;
};

export type DocsHelpSearchRequest = {
  query: string;
  limit?: number;
};

export type DocsHelpSearchResult = {
  query: string;
  hits: readonly DocsHelpSearchHit[];
};

export type DocsHelpGetPageRequest = {
  path: string;
};

export type DocsHelpGetPageResult =
  | { kind: "found"; page: DocsHelpPage }
  | { kind: "missing" };

export type DocsHelpNavPage = {
  path: string;
  title: string;
  group?: string;
};

export type DocsHelpNavGroup = {
  group: string;
  pages: readonly DocsHelpNavPage[];
};

export type DocsHelpNavResult = {
  groups: readonly DocsHelpNavGroup[];
};

export type DocsHelpStatus = {
  available: boolean;
  sourceCommit: string;
  generatedAt: string;
  pageCount: number;
  docsSiteUrl: string;
};
