import { SearchSurfaceV2 } from "@repo/app/search/components/search-surface-v2";
import { SearchSurfaceModeKind } from "@repo/app/search/components/search-surface-v2-props";
import { docsHitsToSurfaceResults } from "./docs-search-surface-results";
import { useDocsCommandSearch } from "./use-docs-command-search";

type DocsSearchSurfaceGroupProps = {
  query: string;
  onDismiss: () => void;
};

export function DocsSearchSurfaceGroup({
  onDismiss,
  query,
}: Readonly<DocsSearchSurfaceGroupProps>) {
  const { hasFailed, hits, isSearching, retry } = useDocsCommandSearch(query);
  return (
    <SearchSurfaceV2
      mode={{
        kind: SearchSurfaceModeKind.Overlay,
        groupHeading: DOCS_RESULT_GROUP_HEADING,
        notRunPrompt: DOCS_NOT_RUN_PROMPT,
      }}
      onActivateResult={onDismiss}
      onRetry={retry}
      query={query}
      read={{
        hasRun: query.trim().length > 0,
        isLoading: isSearching,
        isUnavailable: hasFailed,
        unavailableReason: null,
        resultCount: hits.length,
      }}
      results={docsHitsToSurfaceResults(hits)}
    />
  );
}

const DOCS_RESULT_GROUP_HEADING = "Docs";

export const DOCS_NOT_RUN_PROMPT = "Type to search the documentation.";
