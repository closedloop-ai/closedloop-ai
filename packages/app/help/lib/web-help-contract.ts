import type { DocsHelpCorpusCopy } from "./docs-help-labels";

export const DOCS_HELP_NAV_PATH = "/api/docs-help";

export const DOCS_HELP_PAGE_PATH = "/api/docs-help/page";

export const DOCS_HELP_SEARCH_PATH = "/api/docs-help/search";

export const DOCS_SEARCH_DEBOUNCE_MS = 200;

export const WEB_DOCS_CORPUS_COPY: DocsHelpCorpusCopy = {
  corpusUnavailableDetail: "We couldn't load the documentation just now.",
  corpusUnavailableTitle: "Docs aren't available right now",
  navEmptyDetail: "No documentation sections came back with this response.",
  pageMissingDetail: "This page isn't in the documentation we're serving.",
};

export const DocsCorpusFailureReason = {
  NotDeployed: "not-deployed",
  ReadFailed: "read-failed",
} as const;
export type DocsCorpusFailureReason =
  (typeof DocsCorpusFailureReason)[keyof typeof DocsCorpusFailureReason];

export const WEB_DOCS_CORPUS_COPY_NOT_DEPLOYED: DocsHelpCorpusCopy = {
  ...WEB_DOCS_CORPUS_COPY,
  corpusUnavailableDetail:
    "This deployment doesn't carry the documentation. It's all on the docs site.",
  corpusUnavailableTitle: "Docs aren't part of this build",
};
