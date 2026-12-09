"use client";

import {
  isOfferedSearchType,
  OFFERED_SEARCH_ENTITY_TYPES,
  type OfferedSearchEntityType,
  type SearchEntityType,
} from "@repo/api/src/types/search-entity-kind";
import { Button } from "@repo/design-system/components/ui/button";
import { Chip } from "@repo/design-system/components/ui/chip";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { FilterChip } from "@repo/design-system/components/ui/filter-chip";
import { Link } from "@repo/navigation/link";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { AlertCircleIcon, AlertTriangleIcon, SearchXIcon } from "lucide-react";
import { formatDate } from "../../shared/lib/date-utils";
import {
  type OfferedSearchHit,
  parseSnippetSegments,
  SEARCH_ENTITY_TYPE_ICONS,
  SEARCH_ENTITY_TYPE_LABELS,
  type SnippetSegment,
  searchHitOrgRelativeRoute,
} from "../lib/search-display";
import { SearchResultsSkeleton } from "./search-results-skeleton";
import { SnippetHighlight } from "./snippet-highlight";

type UnifiedSearchResultsProps = {
  results: OfferedSearchHit[];
  isLoading: boolean;
  isError: boolean;
  filterErrorMessage?: string;
  activeTypes: SearchEntityType[];
  onToggleType: (type: SearchEntityType) => void;
  onSelectResult?: () => void;
  hideActiveFacetChips?: boolean;
  hideTypeFacets?: boolean;
  onRetry?: () => void;
};

export function UnifiedSearchResults({
  results,
  isLoading,
  isError,
  filterErrorMessage,
  activeTypes,
  onToggleType,
  onSelectResult,
  hideActiveFacetChips = false,
  hideTypeFacets = false,
  onRetry,
}: UnifiedSearchResultsProps) {
  const offeredActiveTypes = activeTypes.filter(isOfferedSearchType);
  const showActiveFacetChips =
    !(hideTypeFacets || hideActiveFacetChips) && offeredActiveTypes.length > 0;
  return (
    <div className="flex flex-col gap-4">
      {hideTypeFacets ? null : (
        <SearchTypeFacets
          activeTypes={activeTypes}
          onToggleType={onToggleType}
        />
      )}
      {showActiveFacetChips ? (
        <ActiveFacetChips
          activeTypes={offeredActiveTypes}
          onRemove={onToggleType}
        />
      ) : null}
      {filterErrorMessage ? (
        <FilterErrorBanner message={filterErrorMessage} />
      ) : (
        <UnifiedResultsBody
          isError={isError}
          isLoading={isLoading}
          onRetry={onRetry}
          onSelectResult={onSelectResult}
          results={results}
        />
      )}
    </div>
  );
}

function ActiveFacetChips({
  activeTypes,
  onRemove,
}: Readonly<{
  activeTypes: OfferedSearchEntityType[];
  onRemove: (type: SearchEntityType) => void;
}>) {
  return (
    <fieldset className="flex flex-wrap items-center gap-1 border-0 p-0">
      <legend className="sr-only">Active type filters</legend>
      {activeTypes.map((type) => (
        <FilterChip
          key={type}
          label={SEARCH_ENTITY_TYPE_LABELS[type]}
          onRemove={() => onRemove(type)}
        />
      ))}
    </fieldset>
  );
}

function FilterErrorBanner({ message }: Readonly<{ message: string }>) {
  return (
    <div
      className="flex items-start gap-2 rounded-md border border-destructive/25 bg-destructive/12 px-3 py-2 text-destructive text-sm"
      role="alert"
    >
      <AlertCircleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

function UnifiedResultsBody({
  results,
  isLoading,
  isError,
  onSelectResult,
  onRetry,
}: Readonly<{
  results: OfferedSearchHit[];
  isLoading: boolean;
  isError: boolean;
  onSelectResult?: () => void;
  onRetry?: () => void;
}>) {
  if (isError) {
    return <ResultsLoadError onRetry={onRetry} />;
  }

  if (isLoading) {
    return <SearchResultsSkeleton loadingLabel="Loading search results" />;
  }

  if (results.length === 0) {
    return (
      <EmptyState
        description="Nothing matched your query. Try broadening the terms or removing a filter."
        icon={SearchXIcon}
        title="No results"
      />
    );
  }

  return (
    <ul className="flex flex-col divide-y divide-border">
      {results.map((hit) => (
        <SearchHitRow
          hit={hit}
          key={`${hit.entityType}:${hit.entityId}`}
          onSelect={onSelectResult}
        />
      ))}
    </ul>
  );
}

function ResultsLoadError({ onRetry }: Readonly<{ onRetry?: () => void }>) {
  return (
    <EmptyState
      action={
        onRetry ? (
          <Button onClick={onRetry} size="sm" type="button" variant="outline">
            Try again
          </Button>
        ) : undefined
      }
      description="Something went wrong loading these results. Your query is fine; this is on our end."
      icon={AlertTriangleIcon}
      title="Couldn't load results"
    />
  );
}

function SearchTypeFacets({
  activeTypes,
  onToggleType,
}: Readonly<{
  activeTypes: SearchEntityType[];
  onToggleType: (type: SearchEntityType) => void;
}>) {
  const allTypesActive = activeTypes.length === 0;

  return (
    <fieldset className="flex flex-wrap items-center gap-2 border-0 p-0">
      <legend className="sr-only">Filter results by type</legend>
      {OFFERED_SEARCH_ENTITY_TYPES.map((type) => {
        const isActive = allTypesActive || activeTypes.includes(type);
        return (
          <Chip
            aria-pressed={isActive}
            asChild
            interactive
            key={type}
            variant={isActive ? "accent" : "muted"}
          >
            <button
              className="touch:min-h-tap-min"
              onClick={() => onToggleType(type)}
              type="button"
            >
              {SEARCH_ENTITY_TYPE_LABELS[type]}
            </button>
          </Chip>
        );
      })}
    </fieldset>
  );
}

function SearchHitRow({
  hit,
  onSelect,
}: Readonly<{ hit: OfferedSearchHit; onSelect?: () => void }>) {
  const buildOrgPath = useOrgPath();
  const segments = parseSnippetSegments(hit.snippet);
  const body = <SearchHitBody hit={hit} segments={segments} />;

  const route = searchHitOrgRelativeRoute(hit);
  if (route === null) {
    return (
      <li>
        <div className="flex gap-3 px-2 py-3">{body}</div>
      </li>
    );
  }

  const href = buildOrgPath(route);
  return (
    <li>
      <Link
        className="flex gap-3 rounded-md px-2 py-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
        href={href}
        onClick={onSelect}
      >
        {body}
      </Link>
    </li>
  );
}

function SearchHitBody({
  hit,
  segments,
}: Readonly<{ hit: OfferedSearchHit; segments: SnippetSegment[] }>) {
  const Icon = SEARCH_ENTITY_TYPE_ICONS[hit.entityType];
  return (
    <>
      <Icon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate font-medium text-foreground">
          {hit.title}
        </span>
        <p className="line-clamp-2 text-muted-foreground text-sm">
          <SnippetHighlight segments={segments} />
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground text-xs">
          <span className="font-medium text-foreground">
            {SEARCH_ENTITY_TYPE_LABELS[hit.entityType]}
          </span>
          <span>Updated {formatDate(hit.updatedAt)}</span>
        </div>
      </div>
    </>
  );
}
