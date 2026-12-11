"use client";

import {
  CommandGroup,
  CommandItem,
} from "@repo/design-system/components/ui/command";
import { Link } from "@repo/navigation/link";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";
import type { MouseEvent, ReactNode } from "react";
import { parseSnippetSegments } from "../lib/search-display";
import type { SearchSurfaceResult } from "../lib/search-surface-model";
import {
  type SearchSurfaceMode,
  SearchSurfaceModeKind,
} from "./search-surface-v2-props";
import { SnippetHighlight } from "./snippet-highlight";

export function SearchSurfaceRows({
  mode,
  onActivateResult,
  results,
}: Readonly<{
  mode: SearchSurfaceMode;
  onActivateResult?: (result: SearchSurfaceResult) => void;
  results: readonly SearchSurfaceResult[];
}>) {
  if (mode.kind === SearchSurfaceModeKind.Overlay) {
    return (
      <CommandGroup heading={mode.groupHeading}>
        {results.map((result) => (
          <SearchSurfaceOverlayRow
            key={result.key}
            onActivateResult={onActivateResult}
            result={result}
          />
        ))}
      </CommandGroup>
    );
  }

  return (
    <ul className="flex flex-col divide-y divide-border">
      {results.map((result) => (
        <li key={result.key}>
          <SearchSurfacePageRow
            onActivateResult={onActivateResult}
            result={result}
          />
        </li>
      ))}
    </ul>
  );
}

function SearchSurfaceOverlayRow({
  onActivateResult,
  result,
}: Readonly<{
  onActivateResult?: (result: SearchSurfaceResult) => void;
  result: SearchSurfaceResult;
}>) {
  const { navigate } = useNavigation();
  const href = useRowHref(result);

  const activateFromKeyboard = () => {
    if (href !== null) {
      navigate(href);
    }
    onActivateResult?.(result);
  };

  const activateFromClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.stopPropagation();
    if (isBrowserHandledClick(event)) {
      return;
    }
    onActivateResult?.(result);
  };

  return (
    <CommandItem onSelect={activateFromKeyboard} value={result.key}>
      <SearchSurfaceRowLink dense href={href} onRowClick={activateFromClick}>
        <SearchSurfaceRowBody dense result={result} />
      </SearchSurfaceRowLink>
    </CommandItem>
  );
}

function SearchSurfacePageRow({
  onActivateResult,
  result,
}: Readonly<{
  onActivateResult?: (result: SearchSurfaceResult) => void;
  result: SearchSurfaceResult;
}>) {
  const href = useRowHref(result);
  return (
    <SearchSurfaceRowLink
      href={href}
      onRowClick={(event) => {
        if (isBrowserHandledClick(event)) {
          return;
        }
        onActivateResult?.(result);
      }}
    >
      <SearchSurfaceRowBody result={result} />
    </SearchSurfaceRowLink>
  );
}

function useRowHref(result: SearchSurfaceResult): string | null {
  const buildOrgPath = useOrgPath();
  return result.destination === null ? null : buildOrgPath(result.destination);
}

function isBrowserHandledClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

function SearchSurfaceRowLink({
  children,
  dense = false,
  href,
  onRowClick,
}: Readonly<{
  children: ReactNode;
  dense?: boolean;
  href: string | null;
  onRowClick: (event: MouseEvent<HTMLAnchorElement>) => void;
}>) {
  if (href === null) {
    return <div className={dense ? ROW_BASE : ROW_PAGE}>{children}</div>;
  }
  return (
    <Link
      className={dense ? ROW_BASE : ROW_PAGE}
      href={href}
      onClick={onRowClick}
      tabIndex={dense ? -1 : undefined}
    >
      {children}
    </Link>
  );
}

const ROW_BASE = "flex w-full gap-3";
const ROW_PAGE =
  "flex w-full gap-3 rounded-md px-2 py-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none";

function SearchSurfaceRowBody({
  dense = false,
  result,
}: Readonly<{ dense?: boolean; result: SearchSurfaceResult }>) {
  const Icon = result.icon;
  return (
    <>
      <Icon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate font-medium text-foreground">
            {result.title}
          </span>
          {dense ? <SearchSurfaceRowMeta result={result} /> : null}
        </span>
        {result.snippet.length > 0 ? (
          <p
            className={
              dense
                ? "line-clamp-1 text-muted-foreground text-xs"
                : "line-clamp-2 text-muted-foreground text-sm"
            }
          >
            <SnippetHighlight segments={parseSnippetSegments(result.snippet)} />
          </p>
        ) : null}
        {dense ? null : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <SearchSurfaceRowMeta result={result} />
          </div>
        )}
      </div>
    </>
  );
}

function SearchSurfaceRowMeta({
  result,
}: Readonly<{ result: SearchSurfaceResult }>) {
  return (
    <>
      <span className="shrink-0 font-medium text-foreground text-xs">
        {result.kindLabel}
      </span>
      {result.meta === undefined ? null : (
        <span className="shrink-0 text-muted-foreground text-xs">
          {result.meta}
        </span>
      )}
    </>
  );
}
