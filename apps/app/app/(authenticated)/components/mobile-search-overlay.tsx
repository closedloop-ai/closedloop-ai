"use client";

import type { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { SearchTypeahead } from "@repo/app/search/components/search-typeahead";
import { UnifiedSearchResults } from "@repo/app/search/components/unified-search-results";
import {
  MIN_UNIFIED_QUERY_LENGTH,
  useSearchPanelState,
} from "@repo/app/search/hooks/use-search";
import { Button } from "@repo/design-system/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@repo/design-system/components/ui/sheet";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { SearchIcon } from "lucide-react";
import { useState } from "react";

export function MobileSearchOverlay() {
  const [open, setOpen] = useState(false);
  const [openCount, setOpenCount] = useState(0);

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setOpenCount((count) => count + 1);
    }
    setOpen(next);
  };

  return (
    <Sheet onOpenChange={handleOpenChange} open={open}>
      <Button
        aria-label="Search"
        className="md:hidden"
        onClick={() => handleOpenChange(true)}
        size="icon"
        type="button"
        variant="ghost"
      >
        <SearchIcon className="size-4" />
      </Button>
      <MobileSearchSheet key={openCount} onClose={() => setOpen(false)} />
    </Sheet>
  );
}

function MobileSearchSheet({ onClose }: Readonly<{ onClose: () => void }>) {
  const buildOrgPath = useOrgPath();
  const { navigate } = useNavigation();
  const [query, setQuery] = useState("");
  const [activeTypes, setActiveTypes] = useState<SearchEntityType[]>([]);

  const { results, isLoading, isError, filterErrorMessage } =
    useSearchPanelState({ query, types: activeTypes });

  const showResults = query.trim().length >= MIN_UNIFIED_QUERY_LENGTH;

  const handleToggleType = (type: SearchEntityType) => {
    setActiveTypes((current) =>
      current.includes(type)
        ? current.filter((t) => t !== type)
        : [...current, type]
    );
  };

  const handleSubmit = (submitted: string) => {
    const next = submitted.trim();
    if (!next) {
      return;
    }
    onClose();
    const params = new URLSearchParams({ q: next });
    for (const type of activeTypes) {
      params.append("types", type);
    }
    navigate(buildOrgPath(`/search?${params.toString()}`));
  };

  return (
    <SheetContent className="h-dvh gap-0 p-0" hideClose side="top">
      <SheetHeader className="gap-0 px-3 pt-3 pb-2">
        <SheetTitle className="sr-only">Search</SheetTitle>
        <SheetDescription className="sr-only">{SEARCH_PROMPT}</SheetDescription>
        <SearchTypeahead
          onClear={() => setQuery("")}
          onSelectHit={() => onClose()}
          onSubmit={handleSubmit}
          onValueChange={setQuery}
          showClear={query.length > 0}
          suppressFtsDropdown
          value={query}
        />
      </SheetHeader>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {showResults ? (
          <UnifiedSearchResults
            activeTypes={activeTypes}
            filterErrorMessage={filterErrorMessage}
            hideActiveFacetChips
            isError={isError}
            isLoading={isLoading}
            onSelectResult={onClose}
            onToggleType={handleToggleType}
            results={results}
          />
        ) : (
          <p className="px-2 py-8 text-center text-muted-foreground text-sm">
            {SEARCH_PROMPT}
          </p>
        )}
      </div>
    </SheetContent>
  );
}

const SEARCH_PROMPT =
  "Search documents, projects, sessions, and more. Type : to filter by field, @ to find a person.";
