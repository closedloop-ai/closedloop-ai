"use client";

import { HelpSurfaceV2 } from "@repo/app/help/components/help-surface-v2";
import {
  firstNavigablePath,
  isSearchHitsUnreadable,
  readSearchHits,
} from "@repo/app/help/lib/docs-help-payload-guard";
import {
  DocsHelpBundleStatus,
  type DocsHelpPageState,
  type DocsHelpSource,
} from "@repo/app/help/lib/docs-help-source";
import {
  DOCS_SEARCH_DEBOUNCE_MS,
  DocsCorpusFailureReason,
  WEB_DOCS_CORPUS_COPY,
  WEB_DOCS_CORPUS_COPY_NOT_DEPLOYED,
} from "@repo/app/help/lib/web-help-contract";
import { useDebouncedValue } from "@repo/app/shared/hooks/use-debounced-value";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DocsCorpusUnavailableError,
  DocsHelpPageMissingError,
  useDocsHelpNav,
  useDocsHelpPage,
  useDocsHelpSearch,
} from "@/hooks/queries/use-docs-help";
import { slugifyHeading } from "@/lib/docs-help/docs-slug";

export function WebHelpSurfaceHost({ docsSiteUrl }: { docsSiteUrl: string }) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [pendingHeadingSlug, setPendingHeadingSlug] = useState<string | null>(
    null
  );
  const [searchQuery, setSearchQuery] = useState("");

  const nav = useDocsHelpNav();
  const pageQuery = useDocsHelpPage(selectedPath);
  const debouncedQuery = useDebouncedValue(
    searchQuery.trim(),
    DOCS_SEARCH_DEBOUNCE_MS
  );
  const searchResult = useDocsHelpSearch(debouncedQuery);

  const selectPage = useCallback((path: string, headingSlug?: string) => {
    setSelectedPath(path);
    setPendingHeadingSlug(headingSlug ?? null);
  }, []);

  const onHeadingHandled = useCallback(() => setPendingHeadingSlug(null), []);

  const navGroups = nav.data;
  useEffect(() => {
    if (navGroups === undefined || selectedPath !== null) {
      return;
    }
    const firstPath = firstNavigablePath(navGroups);
    if (firstPath !== null) {
      setSelectedPath(firstPath);
    }
  }, [navGroups, selectedPath]);

  const page: DocsHelpPageState = useMemo(() => {
    if (selectedPath === null) {
      return { kind: "idle" };
    }
    if (pageQuery.data !== undefined) {
      return { kind: "found", page: pageQuery.data };
    }
    if (pageQuery.error instanceof DocsHelpPageMissingError) {
      return { kind: "missing" };
    }
    return pageQuery.error === null ? { kind: "loading" } : { kind: "error" };
  }, [pageQuery.data, pageQuery.error, selectedPath]);

  const rawHits = searchResult.data;
  const searchHits = useMemo(() => readSearchHits(rawHits ?? []), [rawHits]);
  const searchFailed =
    searchResult.isError ||
    (rawHits !== undefined && isSearchHitsUnreadable(rawHits));

  const source: DocsHelpSource = {
    bundleStatus: bundleStatusOf(nav.isError, navGroups !== undefined),
    docsSiteUrl,
    isSearching:
      searchResult.isFetching || debouncedQuery !== searchQuery.trim(),
    navGroups: navGroups === undefined ? [] : navGroups,
    onHeadingHandled,
    onSearchQueryChange: setSearchQuery,
    page,
    pendingHeadingSlug,
    searchFailed,
    searchHits,
    searchQuery,
    selectPage,
    selectedPath,
  };

  return (
    <HelpSurfaceV2
      corpusCopy={corpusCopyFor(nav.error)}
      slugifyHeading={slugifyHeading}
      source={source}
    />
  );
}

function corpusCopyFor(error: unknown) {
  if (
    error instanceof DocsCorpusUnavailableError &&
    error.reason === DocsCorpusFailureReason.NotDeployed
  ) {
    return WEB_DOCS_CORPUS_COPY_NOT_DEPLOYED;
  }
  return WEB_DOCS_CORPUS_COPY;
}

function bundleStatusOf(
  failed: boolean,
  settled: boolean
): DocsHelpBundleStatus {
  if (failed) {
    return DocsHelpBundleStatus.Unavailable;
  }
  return settled ? DocsHelpBundleStatus.Ready : DocsHelpBundleStatus.Loading;
}
