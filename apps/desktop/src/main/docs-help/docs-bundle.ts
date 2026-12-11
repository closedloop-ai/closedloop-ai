import type {
  DocsHelpGetPageResult,
  DocsHelpNavGroup,
  DocsHelpNavResult,
  DocsHelpSearchResult,
  DocsHelpStatus,
} from "../../shared/docs-help-contract.js";
import { DOCS_BUNDLE } from "./docs-bundle-manifest.js";
import type { DocsBundle } from "./docs-bundle-types.js";
import { buildDocsNavTree } from "./docs-nav-tree.js";
import {
  buildDocsSearchIndex,
  type DocsSearchIndex,
} from "./docs-search-index.js";

export type DocsHelpService = {
  search: (query: string, limit?: number) => DocsHelpSearchResult;
  getPage: (path: string) => DocsHelpGetPageResult;
  status: () => DocsHelpStatus;
  nav: () => DocsHelpNavResult;
};

export function createDocsHelpService(bundle: DocsBundle): DocsHelpService {
  const index: DocsSearchIndex = buildDocsSearchIndex(bundle);
  const pagesByPath = new Map(bundle.pages.map((page) => [page.path, page]));
  const available = bundle.pages.length > 0;
  const navGroups: readonly DocsHelpNavGroup[] = buildDocsNavTree(
    bundle.pages.map((page) => ({
      path: page.path,
      title: page.title,
      ...(page.group ? { group: page.group } : {}),
    }))
  );

  const search = (query: string, limit?: number): DocsHelpSearchResult => ({
    query,
    hits: index.search(query, limit),
  });

  const getPage = (path: string): DocsHelpGetPageResult => {
    const page = pagesByPath.get(path);
    return page ? { kind: "found", page } : { kind: "missing" };
  };

  const status = (): DocsHelpStatus => ({
    available,
    sourceCommit: bundle.sourceCommit,
    generatedAt: bundle.generatedAt,
    pageCount: bundle.pages.length,
    docsSiteUrl: bundle.docsSiteUrl,
  });

  const nav = (): DocsHelpNavResult => ({ groups: navGroups });

  return { search, getPage, status, nav };
}

export function loadDocsHelpService(): DocsHelpService {
  return createDocsHelpService(DOCS_BUNDLE);
}
