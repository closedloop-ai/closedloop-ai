"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { XIcon } from "lucide-react";

export function SearchResultCountStrip({
  query,
  loadedCount,
  hasMore,
  isLoading,
  onClear,
}: Readonly<{
  query: string;
  loadedCount: number;
  hasMore: boolean;
  isLoading: boolean;
  onClear: () => void;
}>) {
  const countLabel = hasMore ? `${loadedCount}+` : String(loadedCount);
  const resultNoun = loadedCount === 1 && !hasMore ? "result" : "results";
  const text = isLoading
    ? `Searching for "${query}"…`
    : `${countLabel} ${resultNoun} for "${query}"`;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-border border-b pb-2">
      <p className="text-muted-foreground text-sm">{text}</p>
      <span aria-live="polite" className="sr-only">
        {text}
      </span>
      <Button
        aria-label="Clear search"
        onClick={onClear}
        size="sm"
        type="button"
        variant="outline"
      >
        <XIcon className="size-3.5" />
        Clear
      </Button>
    </div>
  );
}
