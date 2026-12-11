"use client";

import type { SearchHit } from "@repo/api/src/types/search";
import { SearchMode } from "@repo/api/src/types/search";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { SidebarSearchForm } from "../../shared/components/sidebar-search-form";
import { useUnifiedSearch } from "../hooks/use-search";
import { useSearchIntellisense } from "../hooks/use-search-intellisense";
import { searchHitOrgRelativeRoute } from "../lib/search-display";
import { SearchFtsDropdown } from "./search-fts-dropdown";
import { SearchIntellisenseOverlay } from "./search-intellisense-overlay";
import { SEARCH_POPUP_TEST_ID } from "./search-popup-test-id";
import { useSearchPopupAnchor } from "./use-search-popup-anchor";

const TYPEAHEAD_LIMIT = 6;

function typeaheadIds(seed: string): {
  listboxId: string;
  optionId: (index: number) => string;
} {
  return {
    listboxId: `${seed}-listbox`,
    optionId: (index: number) => `${seed}-option-${index}`,
  };
}

type SearchTypeaheadProps = {
  value: string;
  nativeAction?: string;
  nativeMethod?: "get" | "post";
  nativeInputName?: string;
  showClear: boolean;
  onSubmit: (value: string) => void;
  onValueChange: (value: string) => void;
  onClear: () => void;
  onSelectHit?: (hit: SearchHit) => void;
  suppressFtsDropdown?: boolean;
};

export function SearchTypeahead({
  value,
  nativeAction,
  nativeMethod,
  nativeInputName,
  showClear,
  onSubmit,
  onValueChange,
  onClear,
  onSelectHit,
  suppressFtsDropdown = false,
}: SearchTypeaheadProps) {
  const [isFocused, setIsFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [caret, setCaret] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigation = useNavigation();
  const buildOrgPath = useOrgPath();
  const { listboxId, optionId } = typeaheadIds(useId());

  const intellisense = useSearchIntellisense(value, caret);
  const intellisenseOpen = isFocused && intellisense.isOpen;

  const ftsEnabled =
    !suppressFtsDropdown &&
    isFocused &&
    !intellisenseOpen &&
    value.trim().length >= MIN_TYPEAHEAD_QUERY_LENGTH;
  const { data, isLoading, isError } = useUnifiedSearch(
    { query: value, mode: SearchMode.Prefix, limit: TYPEAHEAD_LIMIT },
    { enabled: ftsEnabled }
  );

  const suggestions = data?.results ?? [];
  const ftsOpen =
    !(suppressFtsDropdown || intellisenseOpen) &&
    isFocused &&
    value.trim().length >= MIN_TYPEAHEAD_QUERY_LENGTH;

  const optionCount = intellisenseOpen
    ? intellisense.rows.length
    : suggestions.length;

  const boundedActiveIndex = activeIndex >= optionCount ? -1 : activeIndex;

  const closeDropdown = () => {
    setIsFocused(false);
    setActiveIndex(-1);
  };

  const syncCaret = () => {
    const next = inputRef.current?.selectionStart;
    if (next !== null && next !== undefined) {
      setCaret(next);
    }
  };

  const selectHit = (hit: SearchHit) => {
    closeDropdown();
    onSelectHit?.(hit);
  };

  const commitIntellisense = (index: number) => {
    const result = intellisense.commitRow(index);
    if (!result) {
      return;
    }
    onValueChange(result.text);
    setActiveIndex(-1);
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (input) {
        input.focus();
        input.setSelectionRange(result.caret, result.caret);
        setCaret(result.caret);
      }
    });
  };

  const commitFtsHit = (event: KeyboardEvent<HTMLInputElement>) => {
    const hit = suggestions[boundedActiveIndex];
    const route = hit ? searchHitOrgRelativeRoute(hit) : null;
    if (hit && route !== null) {
      event.preventDefault();
      selectHit(hit);
      navigation.navigate(buildOrgPath(route));
    }
  };

  const handleEnterKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (boundedActiveIndex < 0) {
      return;
    }
    if (intellisenseOpen) {
      event.preventDefault();
      commitIntellisense(boundedActiveIndex);
      return;
    }
    commitFtsHit(event);
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      closeDropdown();
      return;
    }
    if (!(intellisenseOpen || ftsOpen) || optionCount === 0) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % optionCount);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + optionCount) % optionCount);
      return;
    }
    if (event.key === "Enter") {
      handleEnterKey(event);
    }
  };

  const isOpen = intellisenseOpen || ftsOpen;
  const { anchorRef, popupStyle } = useSearchPopupAnchor(isOpen);
  const activeDescendant =
    isOpen && boundedActiveIndex >= 0
      ? optionId(boundedActiveIndex)
      : undefined;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: focus-out tracking only closes the dropdown; the input and result links carry the interactivity.
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: focus-out tracking only closes the dropdown; the input and result links carry the interactivity.
    <div
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          closeDropdown();
        }
      }}
      ref={anchorRef}
    >
      <SidebarSearchForm
        comboboxProps={{
          "aria-activedescendant": activeDescendant,
          "aria-controls": listboxId,
          "aria-expanded": isOpen,
        }}
        inputRef={inputRef}
        nativeAction={nativeAction}
        nativeInputName={nativeInputName}
        nativeMethod={nativeMethod}
        onClear={onClear}
        onInputKeyDown={handleInputKeyDown}
        onInputSelect={syncCaret}
        onSubmit={(submitted) => {
          closeDropdown();
          onSubmit(submitted);
        }}
        onValueChange={(next) => {
          setActiveIndex(-1);
          setIsFocused(true);
          onValueChange(next);
          requestAnimationFrame(syncCaret);
        }}
        showClear={showClear}
        value={value}
      />

      {isOpen && (
        // biome-ignore lint/a11y/noStaticElementInteractions: focus-within tracking only toggles the popup; the input and result rows carry the interactivity.
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: focus-within tracking only toggles the popup; the input and result rows carry the interactivity.
        <div
          className="z-50 flex flex-col"
          data-testid={SEARCH_POPUP_TEST_ID}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              closeDropdown();
            }
          }}
          style={popupStyle}
        >
          {intellisenseOpen ? (
            <SearchIntellisenseOverlay
              activeIndex={boundedActiveIndex}
              listboxId={listboxId}
              onSelect={commitIntellisense}
              optionId={optionId}
              view={intellisense}
            />
          ) : (
            <SearchFtsDropdown
              activeIndex={boundedActiveIndex}
              isError={isError}
              isLoading={isLoading}
              listboxId={listboxId}
              onSelectHit={selectHit}
              optionId={optionId}
              suggestions={suggestions}
            />
          )}
        </div>
      )}
    </div>
  );
}

const MIN_TYPEAHEAD_QUERY_LENGTH = 2;
