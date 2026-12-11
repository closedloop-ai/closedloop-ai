"use client";

import type {
  DocsHelpNavGroup,
  DocsHelpPage,
  DocsHelpSearchHit,
} from "@repo/app/help/lib/docs-help-payload";
import {
  DOCS_HELP_NAV_PATH,
  DOCS_HELP_PAGE_PATH,
  DOCS_HELP_SEARCH_PATH,
  DocsCorpusFailureReason,
} from "@repo/app/help/lib/web-help-contract";
import { useQuery } from "@tanstack/react-query";

export const docsHelpKeys = {
  all: ["docs-help"] as const,
  nav: () => [...docsHelpKeys.all, "nav"] as const,
  page: (path: string) => [...docsHelpKeys.all, "page", path] as const,
  search: (query: string) => [...docsHelpKeys.all, "search", query] as const,
};

export class DocsHelpPageMissingError extends Error {
  constructor(path: string) {
    super(`docs page not in this corpus: ${path}`);
    this.name = "DocsHelpPageMissingError";
  }
}

export class DocsCorpusUnavailableError extends Error {
  readonly reason: DocsCorpusFailureReason;

  constructor(status: number, reason: DocsCorpusFailureReason) {
    super(`docs nav read failed: ${status} (${reason})`);
    this.name = "DocsCorpusUnavailableError";
    this.reason = reason;
  }
}

const HTTP_NOT_FOUND = 404;

async function readFailureReason(
  response: Response
): Promise<DocsCorpusFailureReason> {
  try {
    const body = (await response.json()) as { reason?: unknown };
    return body.reason === DocsCorpusFailureReason.NotDeployed
      ? DocsCorpusFailureReason.NotDeployed
      : DocsCorpusFailureReason.ReadFailed;
  } catch {
    return DocsCorpusFailureReason.ReadFailed;
  }
}

export function useDocsHelpNav() {
  return useQuery({
    queryFn: async (): Promise<readonly DocsHelpNavGroup[]> => {
      const response = await fetch(DOCS_HELP_NAV_PATH);
      if (!response.ok) {
        throw new DocsCorpusUnavailableError(
          response.status,
          await readFailureReason(response)
        );
      }
      const body = (await response.json()) as {
        navGroups?: readonly DocsHelpNavGroup[];
      };
      return (body.navGroups ?? null) as readonly DocsHelpNavGroup[];
    },
    queryKey: docsHelpKeys.nav(),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function useDocsHelpPage(path: string | null) {
  return useQuery({
    enabled: path !== null,
    queryFn: async (): Promise<DocsHelpPage> => {
      const requested = path ?? "";
      const response = await fetch(
        `${DOCS_HELP_PAGE_PATH}?path=${encodeURIComponent(requested)}`
      );
      if (response.status === HTTP_NOT_FOUND) {
        throw new DocsHelpPageMissingError(requested);
      }
      if (!response.ok) {
        throw new Error(`docs page read failed: ${response.status}`);
      }
      const body = (await response.json()) as { page: DocsHelpPage };
      return body.page;
    },
    queryKey: docsHelpKeys.page(path ?? ""),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function useDocsHelpSearch(query: string) {
  return useQuery({
    enabled: query !== "",
    queryFn: async (): Promise<readonly DocsHelpSearchHit[]> => {
      const response = await fetch(
        `${DOCS_HELP_SEARCH_PATH}?q=${encodeURIComponent(query)}`
      );
      if (!response.ok) {
        throw new Error(`docs search failed: ${response.status}`);
      }
      const body = (await response.json()) as { hits?: unknown };
      return body.hits as readonly DocsHelpSearchHit[];
    },
    queryKey: docsHelpKeys.search(query),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
}
