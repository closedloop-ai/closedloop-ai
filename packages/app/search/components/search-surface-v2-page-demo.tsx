"use client";

import type { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { parseSearchQuery } from "@repo/api/src/types/search-query";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { Input } from "@repo/design-system/components/ui/input";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@repo/design-system/components/ui/toggle-group";
import { SearchIcon, XIcon } from "lucide-react";
import { useMemo, useState } from "react";
import type { SearchSurfaceReadState } from "../lib/search-surface-model";
import { toggleTypeToken } from "../lib/search-type-tokens";
import { SearchResultCountStrip } from "./search-result-count-strip";
import { SearchSurfaceV2 } from "./search-surface-v2";
import {
  matchesSearchDemoQuery,
  SEARCH_DEMO_HITS,
  SEARCH_DEMO_STATES,
  SearchDemoState,
} from "./search-surface-v2-page-demo-fixtures";
import { SearchSurfaceModeKind } from "./search-surface-v2-props";
import { SearchTypeControl } from "./search-type-control";

export function SearchSurfaceV2PageDemo() {
  const [demoState, setDemoState] = useState<SearchDemoState>(
    SearchDemoState.Results
  );
  const [committedQuery, setCommittedQuery] = useState("agent");
  const [draftQuery, setDraftQuery] = useState("agent");

  const parsed = useMemo(
    () => parseSearchQuery(committedQuery),
    [committedQuery]
  );
  const filterErrorMessage = parsed.errors[0]?.message ?? null;
  const results = useMemo(
    () => SEARCH_DEMO_HITS.filter((hit) => matchesSearchDemoQuery(hit, parsed)),
    [parsed]
  );
  const activeKinds = parsed.filters.type?.kinds ?? [];

  const selectDemoState = (next: SearchDemoState) => {
    const meta = SEARCH_DEMO_STATES.find((entry) => entry.state === next);
    if (!meta) {
      return;
    }
    setDemoState(next);
    setDraftQuery(meta.query);
    setCommittedQuery(meta.query);
  };

  const commitQuery = (next: string) => {
    setDraftQuery(next);
    setCommittedQuery(next);
    setDemoState(
      next.trim().length === 0 ? SearchDemoState.Empty : SearchDemoState.Results
    );
  };

  const handleToggleKind = (kind: SearchEntityType) => {
    commitQuery(toggleTypeToken(committedQuery, kind));
  };

  const readState = toReadState(demoState, {
    filterErrorMessage,
    hasQuery: committedQuery.trim().length > 0,
    resultCount: results.length,
  });
  const showCountStrip =
    readState.hasRun && !readState.isUnavailable && !isForcedError(demoState);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <h1 className="sr-only">Search results</h1>

      <DemoStateSwitcher onSelect={selectDemoState} value={demoState} />

      <div className="flex items-start gap-2">
        <form
          className="relative flex-1"
          onSubmit={(event) => {
            event.preventDefault();
            commitQuery(draftQuery);
          }}
        >
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label="Search query"
            className="h-11 pr-10 pl-9 text-base md:text-base"
            onChange={(event) => setDraftQuery(event.target.value)}
            placeholder="Search, or type a filter: type:agent_session status:DONE"
            type="text"
            value={draftQuery}
          />
          {draftQuery.length > 0 ? (
            <button
              aria-label="Clear query"
              className={`absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground ${CHIP_FOCUS_RING_CLASS}`}
              onClick={() => commitQuery("")}
              type="button"
            >
              <XIcon aria-hidden="true" className="size-4" />
            </button>
          ) : null}
        </form>
        <SearchTypeControl
          activeKinds={activeKinds}
          onToggleKind={handleToggleKind}
        />
      </div>

      {showCountStrip ? (
        <SearchResultCountStrip
          hasMore={SEARCH_DEMO_STATE_HAS_MORE[demoState]}
          isLoading={readState.isLoading}
          loadedCount={results.length}
          onClear={() => commitQuery("")}
          query={committedQuery}
        />
      ) : null}

      <SearchSurfaceV2
        mode={{ kind: SearchSurfaceModeKind.Page, onRunExample: commitQuery }}
        onRetry={() => setDemoState(SearchDemoState.Results)}
        query={committedQuery}
        read={readState}
        results={results}
      />
    </div>
  );
}

function DemoStateSwitcher({
  value,
  onSelect,
}: Readonly<{
  value: SearchDemoState;
  onSelect: (state: SearchDemoState) => void;
}>) {
  return (
    <ToggleGroup
      className="flex-wrap"
      onValueChange={(next) => {
        if (next) {
          onSelect(next as SearchDemoState);
        }
      }}
      size="sm"
      type="single"
      value={value}
      variant="outline"
    >
      {SEARCH_DEMO_STATES.map((entry) => (
        <ToggleGroupItem
          aria-label={`Show ${entry.label} state`}
          key={entry.state}
          value={entry.state}
        >
          {entry.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

const SEARCH_DEMO_STATE_FORCED_READ: Readonly<
  Record<SearchDemoState, "loading" | "unavailable" | null>
> = {
  [SearchDemoState.Results]: null,
  [SearchDemoState.Empty]: null,
  [SearchDemoState.Loading]: "loading",
  [SearchDemoState.LoadError]: "unavailable",
  [SearchDemoState.FilterError]: null,
  [SearchDemoState.NoResults]: null,
  [SearchDemoState.TooMany]: null,
};

const SEARCH_DEMO_STATE_HAS_MORE: Readonly<Record<SearchDemoState, boolean>> = {
  [SearchDemoState.Results]: false,
  [SearchDemoState.Empty]: false,
  [SearchDemoState.Loading]: false,
  [SearchDemoState.LoadError]: false,
  [SearchDemoState.FilterError]: false,
  [SearchDemoState.NoResults]: false,
  [SearchDemoState.TooMany]: true,
};

function isForcedError(state: SearchDemoState): boolean {
  return SEARCH_DEMO_STATE_FORCED_READ[state] === "unavailable";
}

function toReadState(
  state: SearchDemoState,
  derived: Readonly<{
    filterErrorMessage: string | null;
    hasQuery: boolean;
    resultCount: number;
  }>
): SearchSurfaceReadState {
  const forced = SEARCH_DEMO_STATE_FORCED_READ[state];

  if (forced === "loading") {
    return {
      hasRun: true,
      isLoading: true,
      isUnavailable: false,
      resultCount: 0,
      unavailableReason: null,
    };
  }

  if (forced === "unavailable") {
    return {
      hasRun: true,
      isLoading: false,
      isUnavailable: true,
      resultCount: 0,
      unavailableReason: null,
    };
  }

  return {
    hasRun: derived.hasQuery,
    isLoading: false,
    isUnavailable: derived.filterErrorMessage !== null,
    resultCount: derived.resultCount,
    unavailableReason: derived.filterErrorMessage,
  };
}
