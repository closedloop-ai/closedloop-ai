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

export type DocsHelpNavPage = {
  path: string;
  title: string;
  group?: string;
};

export type DocsHelpNavGroup = {
  group: string;
  pages: readonly DocsHelpNavPage[];
};

export const DOCS_HELP_VIEW_ONLINE_LABEL = "View online";
