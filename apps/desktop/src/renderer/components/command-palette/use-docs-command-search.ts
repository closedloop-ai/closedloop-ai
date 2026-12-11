import { useCallback, useEffect, useState } from "react";
import type { DocsHelpSearchHit } from "../../../shared/docs-help-contract";
import { getDocsHelpApi } from "../help/docs-help-api";

const SEARCH_DEBOUNCE_MS = 150;

const MAX_DOCS_COMMAND_HITS = 8;

export type UseDocsCommandSearch = {
  hits: readonly DocsHelpSearchHit[];
  isSearching: boolean;
  hasFailed: boolean;
  retry: () => void;
};

export function useDocsCommandSearch(query: string): UseDocsCommandSearch {
  const [hits, setHits] = useState<readonly DocsHelpSearchHit[]>([]);
  const [hasFailed, setHasFailed] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [resolvedQuery, setResolvedQuery] = useState("");

  // biome-ignore lint/correctness/useExhaustiveDependencies: retryNonce is an intentional restart trigger (the surface's Retry bumps it), not a value read inside the effect — a retry for an UNCHANGED query has no other dependency that could change.
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      setHits([]);
      setHasFailed(false);
      setResolvedQuery("");
      return;
    }
    const api = getDocsHelpApi();
    if (!api) {
      setHits([]);
      setHasFailed(true);
      setResolvedQuery(trimmed);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .search(trimmed, MAX_DOCS_COMMAND_HITS)
        .then((result) => {
          if (!cancelled) {
            setHits(result.hits);
            setHasFailed(false);
            setResolvedQuery(trimmed);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setHits([]);
            setHasFailed(true);
            setResolvedQuery(trimmed);
          }
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, retryNonce]);

  const retry = useCallback(() => {
    setResolvedQuery("");
    setRetryNonce((nonce) => nonce + 1);
  }, []);

  const trimmedQuery = query.trim();
  const isSearching = trimmedQuery.length > 0 && trimmedQuery !== resolvedQuery;
  return {
    hits: isSearching ? [] : hits,
    isSearching,
    hasFailed: !isSearching && hasFailed,
    retry,
  };
}
