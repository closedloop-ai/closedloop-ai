"use client";

import {
  SearchSurfaceState,
  searchSurfaceState,
} from "../lib/search-surface-model";
import type { SearchSurfaceV2Props } from "./search-surface-v2-props";
import { SearchSurfaceRows } from "./search-surface-v2-rows";
import { SearchSurfaceStates } from "./search-surface-v2-states";

export function SearchSurfaceV2({
  mode,
  onActivateResult,
  onRetry,
  query,
  read,
  results,
}: SearchSurfaceV2Props) {
  const state = searchSurfaceState(read);
  return (
    <div
      className="flex flex-col gap-4"
      data-testid={SEARCH_SURFACE_V2_TEST_ID}
    >
      {state === SearchSurfaceState.Ready ? (
        <SearchSurfaceRows
          mode={mode}
          onActivateResult={onActivateResult}
          results={results}
        />
      ) : (
        <SearchSurfaceStates
          mode={mode}
          onRetry={onRetry}
          query={query}
          state={state}
          unavailableReason={read.unavailableReason}
        />
      )}
    </div>
  );
}

export const SEARCH_SURFACE_V2_TEST_ID = "search-surface-v2";
