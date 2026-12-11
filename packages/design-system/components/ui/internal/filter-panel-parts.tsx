"use client";

import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { DropdownMenuSeparator } from "@closedloop-ai/design-system/components/ui/dropdown-menu";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { SearchIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";


export type QuickFilterChip = {
  id: string;
  label: string;
  leading?: ReactNode;
  onToggle: () => void;
  pressed: boolean;
};

export function QuickFilterChips({
  chips,
  heading,
}: {
  chips: readonly QuickFilterChip[];
  heading: string;
}) {
  if (chips.length === 0) {
    return null;
  }
  return (
    <section aria-label={heading} className="space-y-2">
      <h4 className="font-medium text-muted-foreground text-sm">{heading}</h4>
      <div className="flex flex-wrap gap-2">
        {chips.map((chip) => (
          <Button
            aria-pressed={chip.pressed}
            className={cn(
              "rounded-full shadow-none",
              chip.pressed &&
                "border-primary/20 bg-primary/10 text-primary hover:bg-primary/15"
            )}
            key={chip.id}
            onClick={chip.onToggle}
            size="sm"
            variant="outline"
          >
            {chip.leading}
            {chip.label}
          </Button>
        ))}
      </div>
    </section>
  );
}

export function FilterPanelSearch({
  onChange,
  placeholder,
  value,
}: {
  onChange: (value: string) => void;
  placeholder: string;
  value: string;
}) {
  return (
    <div className="flex h-8 items-center gap-2 rounded-md border px-2">
      <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <input
        aria-label={placeholder || "Search"}
        className="h-5 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        type="text"
        value={value}
      />
      {value ? (
        <button
          aria-label="Clear search"
          className="-mr-1 flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
          onClick={() => onChange("")}
          type="button"
        >
          <XIcon className="size-4" />
        </button>
      ) : null}
    </div>
  );
}

export function FilterTextSearch({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <>
      <div className="flex items-center gap-2 px-2 py-1.5">
        <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          aria-label={placeholder || "Search"}
          className="h-5 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => event.stopPropagation()}
          placeholder={placeholder}
          type="text"
          value={value}
        />
        {value && (
          <button
            aria-label="Clear search"
            className="-mr-1 flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
            onClick={() => onChange("")}
            type="button"
          >
            <XIcon className="size-4" />
          </button>
        )}
      </div>
      <DropdownMenuSeparator />
    </>
  );
}

export function SubMenuSearch({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  // Stays put while a long option list scrolls under it (ISS-13758). The
  // negative margins reach over the host menu's p-1 so no row shows above it.
  return (
    <div className="sticky -top-1 z-10 -mx-1 -mt-1 bg-popover px-1 pt-1">
      <div className="px-2 pt-0.5 pb-1.5">
        <input
          aria-label={placeholder || "Search"}
          className="h-6 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => event.stopPropagation()}
          placeholder={placeholder}
          type="text"
          value={value}
        />
      </div>
      <DropdownMenuSeparator className="mt-0 mb-1" />
    </div>
  );
}
