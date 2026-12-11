"use client";

import { Input } from "@repo/design-system/components/ui/input";
import { cn } from "@repo/design-system/lib/utils";
import { CornerDownLeftIcon, SearchIcon, XIcon } from "lucide-react";
import type {
  ComponentPropsWithoutRef,
  FormEvent,
  KeyboardEvent,
  RefObject,
} from "react";

export type SidebarSearchFormProps = {
  value: string;
  nativeAction?: string;
  nativeMethod?: ComponentPropsWithoutRef<"form">["method"];
  nativeInputName?: string;
  placeholder?: string;
  showClear: boolean;
  onSubmit: (value: string) => void;
  onValueChange: (value: string) => void;
  onClear: () => void;
  onInputKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  onInputSelect?: () => void;
  comboboxProps?: {
    "aria-controls"?: string;
    "aria-expanded"?: boolean;
    "aria-activedescendant"?: string;
  };
};

const DEFAULT_PLACEHOLDER = "Search";

export function SidebarSearchForm({
  value,
  nativeAction,
  nativeMethod,
  nativeInputName,
  placeholder = DEFAULT_PLACEHOLDER,
  showClear,
  onSubmit,
  onValueChange,
  onClear,
  onInputKeyDown,
  inputRef,
  onInputSelect,
  comboboxProps,
}: SidebarSearchFormProps) {
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit(value);
  };

  const showEnterHint = value.trim().length > 0;

  return (
    <form
      action={nativeAction}
      className="flex items-center px-2 pt-2.5"
      method={nativeMethod}
      onSubmit={handleSubmit}
    >
      <div className="relative w-full">
        <SearchIcon
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
          size={14}
        />
        <Input
          aria-activedescendant={comboboxProps?.["aria-activedescendant"]}
          aria-controls={comboboxProps?.["aria-controls"]}
          aria-describedby={ENTER_HINT_DESCRIPTION_ID}
          aria-expanded={comboboxProps?.["aria-expanded"]}
          aria-label="Search"
          {...(comboboxProps
            ? { "aria-autocomplete": "list" as const, role: "combobox" }
            : {})}
          className={cn(
            "h-8 touch:h-tap-min rounded-full border-input-border bg-transparent py-1.5 pr-8 pl-8 text-xs shadow-none focus-visible:bg-background",
            showEnterHint && !showClear && "pr-16",
            showEnterHint && showClear && "pr-24"
          )}
          name={nativeInputName}
          onChange={(event) => onValueChange(event.target.value)}
          onKeyDown={onInputKeyDown}
          onSelect={onInputSelect}
          placeholder={placeholder}
          ref={inputRef}
          type="text"
          value={value}
        />
        <span className="sr-only" id={ENTER_HINT_DESCRIPTION_ID}>
          Press Enter to search
        </span>
        {showEnterHint && (
          <span
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute top-1/2 inline-flex -translate-y-1/2 items-center gap-1 text-[10px] text-muted-foreground",
              showClear ? "right-8" : "right-2.5"
            )}
          >
            <CornerDownLeftIcon size={12} />
            <kbd className="font-sans">Enter</kbd>
          </span>
        )}
        {showClear && (
          <button
            aria-label="Clear search"
            className="absolute top-1/2 right-2 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors after:absolute after:-inset-3 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 md:after:hidden"
            onClick={onClear}
            type="button"
          >
            <XIcon className="size-3" />
          </button>
        )}
      </div>
    </form>
  );
}

const ENTER_HINT_DESCRIPTION_ID = "sidebar-search-enter-hint";
