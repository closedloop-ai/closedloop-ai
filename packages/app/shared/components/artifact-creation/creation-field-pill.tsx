"use client";

import {
  ShortcutNumber,
  shortcutPick,
} from "@repo/app/shared/components/shortcut-number";
import {
  Button,
  buttonVariants,
} from "@repo/design-system/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@repo/design-system/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/design-system/components/ui/popover";
import { USER_SELECT_LOADING_LABEL } from "@repo/design-system/components/ui/user-select-popover";
import { cn } from "@repo/design-system/lib/utils";
import { CheckIcon } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import {
  type CreationChoiceField,
  type CreationFieldValue,
  creationChoiceLabel,
  nextChoiceValue,
  selectedCreationValues,
} from "./artifact-creation-schema";

export function CreationFieldPill({
  className,
  field,
  onChange,
  showMissing = false,
  value,
}: Readonly<{
  className?: string;
  field: CreationChoiceField;
  onChange: (value: CreationFieldValue) => void;
  /**
   * ISS-14493 IL-7 (Daveth Oakhurst, 2026-11-19, "Neutral until submit"): an
   * empty required field stays neutral until a submit has been attempted.
   */
  showMissing?: boolean;
  value: CreationFieldValue | undefined;
}>) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selected = selectedCreationValues(value);
  const missing = Boolean(field.required) && selected.length === 0;
  const selectedOption = field.multiple
    ? undefined
    : field.options.find((option) => option.value === selected[0]);
  const label = creationChoiceLabel(field, value);

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (next) {
      field.onIntent?.();
    } else {
      setSearch("");
    }
  };

  const pick = (optionValue: string) => {
    onChange(nextChoiceValue(field, value, optionValue));
    if (field.closeOnSelect) {
      changeOpen(false);
    }
  };

  const pickByShortcut = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!field.numberShortcuts || search !== "") {
      return;
    }
    const option = shortcutPick(event, field.options);
    if (option) {
      event.preventDefault();
      pick(option.value);
    }
  };

  return (
    <Popover onOpenChange={changeOpen} open={open}>
      <PopoverTrigger asChild>
        <Button
          aria-label={`${field.searchLabel}${field.required ? " Required" : ""}`}
          className={cn(
            CREATION_PILL_CLASS,
            missing && showMissing && "border-destructive/40 text-destructive",

            field.readOnly && "disabled:opacity-100",
            className
          )}
          disabled={field.readOnly}
          onFocus={field.onIntent}
          onPointerEnter={field.onIntent}
          type="button"
          variant="outline"
        >
          {selectedOption?.icon ?? field.icon}
          <span className="truncate">{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Command onKeyDown={pickByShortcut}>
          <CommandInput
            onValueChange={setSearch}
            placeholder={field.searchLabel}
            value={search}
          />
          <CommandList>
            {}
            <CommandEmpty>
              {field.isLoading
                ? USER_SELECT_LOADING_LABEL
                : CREATION_FIELD_EMPTY_LABEL}
            </CommandEmpty>
            {field.options.map((option, index) => {
              const active = selected.includes(option.value);
              return (
                <CommandItem
                  key={option.value}
                  onSelect={() => pick(option.value)}
                  value={`${option.label} ${option.value}`}
                >
                  {field.numberShortcuts ? (
                    <ShortcutNumber value={index + 1} />
                  ) : null}
                  {option.icon}
                  <span className="min-w-0 flex-1 truncate">
                    {option.label}
                  </span>
                  {active ? <CheckIcon className="text-primary" /> : null}
                </CommandItem>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export const CREATION_FIELD_EMPTY_LABEL = "No options found.";

export const CREATION_PILL_CLASS =
  "h-8 max-w-56 gap-1.5 rounded-md border-input-border bg-input px-2 font-normal";

export const CREATION_PILL_TRIGGER_CLASS = cn(
  buttonVariants({ variant: "outline" }),
  CREATION_PILL_CLASS
);
