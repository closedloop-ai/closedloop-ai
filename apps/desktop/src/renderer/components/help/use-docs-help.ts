import {
  firstNavigablePath,
  isSearchHitsUnreadable,
  readSearchHits,
} from "@repo/app/help/lib/docs-help-payload-guard";
import type {
  DocsHelpBundleStatus as DocsHelpBundleState,
  DocsHelpPageState,
} from "@repo/app/help/lib/docs-help-source";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  DocsHelpGetPageResult,
  DocsHelpNavGroup,
  DocsHelpPage,
  DocsHelpSearchHit,
  DocsHelpStatus,
} from "../../../shared/docs-help-contract";
import { getDocsHelpApi } from "./docs-help-api";

const SEARCH_DEBOUNCE_MS = 150;

export type UseDocsHelp = {
  bundleState: DocsHelpBundleState;
  status: DocsHelpStatus | null;
  navGroups: readonly DocsHelpNavGroup[];
  selectedPath: string | null;
  pageState: DocsHelpPageState;
  selectPage: (path: string, headingSlug?: string) => void;
  pendingHeadingSlug: string | null;
  clearPendingHeadingSlug: () => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  searchHits: readonly DocsHelpSearchHit[];
  isSearching: boolean;
  searchFailed: boolean;
};

export type DocsHelpInitialTarget = {
  path: string;
  headingSlug?: string;
};

export type UseDocsHelpOptions = {
  initialTarget?: DocsHelpInitialTarget | null;
};

export function useDocsHelp(options: UseDocsHelpOptions = {}): UseDocsHelp {
  const { initialTarget = null } = options;
  const [bundleState, setBundleState] =
    useState<DocsHelpBundleState>("loading");
  const [status, setStatus] = useState<DocsHelpStatus | null>(null);
  const [navGroups, setNavGroups] = useState<readonly DocsHelpNavGroup[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [pageState, setPageState] = useState<DocsHelpPageState>({
    kind: "idle",
  });
  const [pendingHeading, setPendingHeading] = useState<{
    path: string;
    slug: string;
  } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<readonly DocsHelpSearchHit[]>(
    []
  );
  const [isSearching, setIsSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);

  const pageCacheRef = useRef<Map<string, DocsHelpPage>>(new Map());

  const initialTargetRef = useRef<DocsHelpInitialTarget | null>(initialTarget);
  initialTargetRef.current = initialTarget;

  useEffect(() => {
    const api = getDocsHelpApi();
    if (!api) {
      setBundleState("unavailable");
      return;
    }
    let cancelled = false;
    Promise.all([api.status(), api.nav()])
      .then(([nextStatus, nav]) => {
        if (cancelled) {
          return;
        }
        setStatus(nextStatus);
        const groups = nextStatus.available ? nav.groups : [];
        setNavGroups(groups);
        if (initialTargetRef.current) {
          setBundleState(nextStatus.available ? "ready" : "unavailable");
          return;
        }
        const firstPath = firstNavigablePath(groups);
        setBundleState(nextStatus.available ? "ready" : "unavailable");
        if (firstPath) {
          setSelectedPath(firstPath);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBundleState("unavailable");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (selectedPath === null) {
      setPageState({ kind: "idle" });
      return;
    }
    const cached = pageCacheRef.current.get(selectedPath);
    if (cached) {
      setPageState({ kind: "found", page: cached });
      return;
    }
    const api = getDocsHelpApi();
    if (!api) {
      setPageState({ kind: "missing" });
      return;
    }
    let cancelled = false;
    setPageState({ kind: "loading" });
    api
      .getPage(selectedPath)
      .then((result: DocsHelpGetPageResult) => {
        if (cancelled) {
          return;
        }
        if (result.kind === "found") {
          pageCacheRef.current.set(result.page.path, result.page);
          setPageState({ kind: "found", page: result.page });
          return;
        }
        const resultKind: string = result.kind;
        if (resultKind === "missing") {
          setPageState({ kind: "missing" });
          return;
        }
        setPageState({ kind: "error" });
      })
      .catch(() => {
        if (!cancelled) {
          setPageState({ kind: "error" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPath]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length === 0) {
      setSearchHits([]);
      setIsSearching(false);
      setSearchFailed(false);
      return;
    }
    setSearchFailed(false);
    const api = getDocsHelpApi();
    if (!api) {
      setSearchHits([]);
      return;
    }
    setIsSearching(true);
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .search(trimmed)
        .then((result) => {
          if (!cancelled) {
            setSearchHits(readSearchHits(result.hits));
            setSearchFailed(isSearchHitsUnreadable(result.hits));
            setIsSearching(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setSearchHits([]);
            setIsSearching(false);
            setSearchFailed(true);
          }
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery]);

  const selectPage = useCallback((path: string, headingSlug?: string) => {
    setSelectedPath(path);
    setPendingHeading(headingSlug ? { path, slug: headingSlug } : null);
  }, []);

  const clearPendingHeadingSlug = useCallback(() => {
    setPendingHeading(null);
  }, []);

  useEffect(() => {
    if (!initialTarget) {
      return;
    }
    selectPage(initialTarget.path, initialTarget.headingSlug);
  }, [initialTarget, selectPage]);

  const pendingHeadingSlug =
    pendingHeading &&
    pageState.kind === "found" &&
    pageState.page.path === pendingHeading.path
      ? pendingHeading.slug
      : null;

  return useMemo(
    () => ({
      bundleState,
      status,
      navGroups,
      selectedPath,
      pageState,
      selectPage,
      pendingHeadingSlug,
      clearPendingHeadingSlug,
      searchQuery,
      setSearchQuery,
      searchHits,
      isSearching,
      searchFailed,
    }),
    [
      bundleState,
      status,
      navGroups,
      selectedPath,
      pageState,
      selectPage,
      pendingHeadingSlug,
      clearPendingHeadingSlug,
      searchQuery,
      searchHits,
      isSearching,
      searchFailed,
    ]
  );
}
