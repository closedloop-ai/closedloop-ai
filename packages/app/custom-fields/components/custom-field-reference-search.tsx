"use client";

import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import type {
  CustomFieldReferenceSearchResponse,
  CustomFieldReferenceTarget,
  CustomFieldValueDetail,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import { ReferenceTargetSource } from "@repo/api/src/types/custom-field";
import { useDebouncedValue } from "@repo/app/shared/hooks/use-debounced-value";
import { Button } from "@repo/design-system/components/ui/button";
import { CheckIcon, LinkIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

export function useCustomFieldReferenceSearch({
  field,
  loadOptions,
  open,
  options,
  ownerEntityId,
  value,
}: {
  field: CustomFieldWithOptions;
  loadOptions?: (query: string) => Promise<CustomFieldReferenceSearchResponse>;
  open: boolean;
  options: readonly CustomFieldReferenceTarget[];
  ownerEntityId: string;
  value?: CustomFieldValueDetail;
}) {
  const search = useReferenceTargetSearch({ loadOptions, open });
  const normalizedQuery = search.query.trim().toLowerCase();
  const selectedOptions = (value?.referenceValues ?? []).filter((target) =>
    referenceTargetMatchesQuery(target, normalizedQuery)
  );
  const availableOptions = loadOptions
    ? mergeReferenceTargets(search.targets, selectedOptions)
    : options;
  const matchingOptions = availableOptions
    .filter((target) => !(target.id === ownerEntityId))
    .filter((target) => referenceTargetMatchesField(field, target))
    .filter((target) => referenceTargetMatchesQuery(target, normalizedQuery));

  return {
    hasMore: search.hasMore,
    isSearching: search.isSearching,
    loadError: search.loadError,
    matchingOptions,
    query: search.query,
    setQuery: search.setQuery,
    reset: search.reset,
    retry: search.retry,
  };
}

export function useReferenceTargetSearch({
  loadOptions,
  open,
}: {
  loadOptions?: (query: string) => Promise<CustomFieldReferenceSearchResponse>;
  open: boolean;
}) {
  const [query, setQuery] = useState("");
  const [loadedOptions, setLoadedOptions] = useState<
    readonly CustomFieldReferenceTarget[]
  >([]);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const debouncedQuery = useDebouncedValue(query, 200);
  const searchRequest = useMemo(
    () => ({ query: debouncedQuery.trim(), retryToken }),
    [debouncedQuery, retryToken]
  );
  const isSearching =
    isLoading || (loadOptions !== undefined && query !== debouncedQuery);

  useEffect(() => {
    if (!(open && loadOptions)) {
      return;
    }
    let active = true;
    setIsLoading(true);
    setLoadError(false);
    setLoadedOptions([]);
    loadOptions(searchRequest.query)
      .then((result) => {
        if (!active) {
          return;
        }
        setLoadedOptions(result.targets);
        setHasMore(result.hasMore);
      })
      .catch(() => {
        if (!active) {
          return;
        }
        setLoadError(true);
        setHasMore(false);
      })
      .finally(() => {
        if (active) {
          setIsLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [loadOptions, open, searchRequest]);

  return {
    hasMore,
    isSearching,
    loadError,
    query,
    setQuery,
    targets: loadedOptions,
    reset: () => {
      setQuery("");
      setLoadError(false);
    },
    retry: () => setRetryToken((current) => current + 1),
  };
}

export function ReferenceSearchPanel({
  error,
  hasMore,
  isLoading,
  lockedIds,
  multiple,
  onChoose,
  onQueryChange,
  onRetry,
  options,
  query,
  searchLabel,
  selectedIds,
}: {
  error: boolean;
  hasMore: boolean;
  isLoading: boolean;
  lockedIds?: ReadonlySet<string>;
  multiple: boolean;
  onChoose: (targetId: string) => void;
  onQueryChange: (query: string) => void;
  onRetry: () => void;
  options: readonly CustomFieldReferenceTarget[];
  query: string;
  searchLabel: string;
  selectedIds: readonly string[];
}) {
  return (
    <>
      <div className="border-b p-2">
        <div className="flex items-center gap-2 rounded-md border bg-background px-2">
          <LinkIcon aria-hidden className="size-4 text-muted-foreground" />
          <input
            aria-label={searchLabel}
            autoFocus
            className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="Search references…"
            value={query}
          />
        </div>
      </div>
      <div className="max-h-72 overflow-y-auto p-1">
        <ReferenceSearchResults
          error={error}
          hasMore={hasMore}
          isLoading={isLoading}
          lockedIds={lockedIds}
          multiple={multiple}
          onChoose={onChoose}
          onRetry={onRetry}
          options={options}
          query={query}
          selectedIds={selectedIds}
        />
      </div>
    </>
  );
}

export function ReferenceSearchStatus({
  error,
  isLoading,
  onRetry,
  optionCount,
  query,
}: {
  error: boolean;
  isLoading: boolean;
  onRetry: () => void;
  optionCount: number;
  query: string;
}) {
  if (error) {
    return (
      <div className="flex flex-col items-center gap-2 px-3 py-8 text-center">
        <p className="text-destructive text-sm" role="alert">
          Couldn't load references.
        </p>
        <Button onClick={onRetry} size="sm" type="button" variant="outline">
          Retry
        </Button>
      </div>
    );
  }
  if (isLoading) {
    return (
      <div
        className="px-3 py-8 text-center text-muted-foreground text-sm"
        role="status"
      >
        Loading references…
      </div>
    );
  }
  if (optionCount === 0) {
    return (
      <div
        className="px-3 py-8 text-center text-muted-foreground text-sm"
        role="status"
      >
        {query.trim() ? "No matching references" : "No references available"}
      </div>
    );
  }
  return null;
}

export function ReferenceSearchMoreHint({ hasMore }: { hasMore: boolean }) {
  if (!hasMore) {
    return null;
  }
  return (
    <p className="px-2 py-2 text-muted-foreground text-xs" role="status">
      Keep typing to narrow results.
    </p>
  );
}

function referenceTargetMatchesField(
  field: CustomFieldWithOptions,
  target: CustomFieldReferenceTarget
): boolean {
  if (field.referenceTargetSources.includes(ReferenceTargetSource.Artifact)) {
    return true;
  }
  if (
    field.referenceTargetSources.includes(ReferenceTargetSource.Session) &&
    target.artifactType === ArtifactType.Session
  ) {
    return true;
  }
  if (
    field.referenceTargetSources.includes(ReferenceTargetSource.Branch) &&
    target.artifactType === ArtifactType.Branch
  ) {
    return true;
  }
  return (
    field.referenceTargetSources.includes(ReferenceTargetSource.Issue) &&
    target.artifactType === ArtifactType.Document &&
    target.subtype === ArtifactSubtype.Feature
  );
}

export function referenceTargetMatchesQuery(
  target: CustomFieldReferenceTarget,
  normalizedQuery: string
): boolean {
  return `${target.slug ?? ""} ${target.name}`
    .toLowerCase()
    .includes(normalizedQuery);
}

export function mergeReferenceTargets(
  options: readonly CustomFieldReferenceTarget[],
  selectedOptions: readonly CustomFieldReferenceTarget[]
): CustomFieldReferenceTarget[] {
  const merged = new Map(options.map((option) => [option.id, option]));
  for (const selectedOption of selectedOptions) {
    if (!merged.has(selectedOption.id)) {
      merged.set(selectedOption.id, selectedOption);
    }
  }
  return [...merged.values()];
}

function ReferenceSearchResults({
  error,
  hasMore,
  isLoading,
  lockedIds,
  multiple,
  onChoose,
  onRetry,
  options,
  query,
  selectedIds,
}: {
  error: boolean;
  hasMore: boolean;
  isLoading: boolean;
  lockedIds?: ReadonlySet<string>;
  multiple: boolean;
  onChoose: (targetId: string) => void;
  onRetry: () => void;
  options: readonly CustomFieldReferenceTarget[];
  query: string;
  selectedIds: readonly string[];
}) {
  const status = (
    <ReferenceSearchStatus
      error={error}
      isLoading={isLoading}
      onRetry={onRetry}
      optionCount={options.length}
      query={query}
    />
  );
  if (error || isLoading || options.length === 0) {
    return status;
  }
  return (
    <>
      {options.map((target) => {
        const locked = lockedIds?.has(target.id) === true;
        const selected = locked || selectedIds.includes(target.id);
        return (
          <button
            aria-disabled={locked ? "true" : undefined}
            aria-pressed={multiple ? selected : undefined}
            className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-muted aria-disabled:cursor-default aria-disabled:opacity-60 aria-disabled:hover:bg-transparent"
            key={target.id}
            onClick={() => {
              if (!locked) {
                onChoose(target.id);
              }
            }}
            type="button"
          >
            <span className="shrink-0 font-mono text-muted-foreground text-xs">
              {target.slug ?? target.id}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm">
              {target.name}
            </span>
            {selected ? <CheckIcon aria-hidden className="size-4" /> : null}
          </button>
        );
      })}
      <ReferenceSearchMoreHint hasMore={hasMore} />
    </>
  );
}

export function ReferenceSearchFooter({
  count,
  onDone,
}: {
  count: number;
  onDone: () => void;
}) {
  return (
    <div className="flex items-center justify-between border-t px-3 py-2">
      <span className="text-muted-foreground text-xs">{count} selected</span>
      <button
        className="rounded-md px-2 py-1 font-medium text-sm hover:bg-muted"
        onClick={onDone}
        type="button"
      >
        Done
      </button>
    </div>
  );
}
