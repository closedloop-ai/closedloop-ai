import type { DocsHelpMatchField } from "./docs-help-payload";

export const DOCS_MATCH_FIELD_LABEL: Record<DocsHelpMatchField, string> = {
  title: "Title",
  heading: "Section",
  body: "Body",
  group: "Group",
};

export const DOCS_HELP_SEARCH_FAILED_TITLE = "Couldn't search the docs.";
export const DOCS_HELP_SEARCH_FAILED_DETAIL =
  "This is on our end, not a problem with your query.";

export type DocsHelpCorpusCopy = {
  readonly corpusUnavailableTitle: string;
  readonly corpusUnavailableDetail: string;
  readonly pageMissingDetail: string;
  readonly navEmptyDetail: string;
};
