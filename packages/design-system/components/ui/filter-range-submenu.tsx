"use client";
import { Button } from "@closedloop-ai/design-system/components/ui/button";
import {
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@closedloop-ai/design-system/components/ui/dropdown-menu";
import { Input } from "@closedloop-ai/design-system/components/ui/input";
import { Label } from "@closedloop-ai/design-system/components/ui/label";
import { useEffect, useRef, useState } from "react";
import type { FilterMenuGroup, FilterRangeGroup } from "./table-filters";

export function isFilterMenuGroupActive(group: FilterMenuGroup): boolean {
  if (group.kind === "range") {
    return group.min !== undefined || group.max !== undefined;
  }
  return group.selectedValues.length > 0;
}

export function parseRangeInput(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
}

export function formatRangeValue(
  min: number | undefined,
  max: number | undefined
): string | null {
  const lower = Number.isFinite(min) ? min : undefined;
  const upper = Number.isFinite(max) ? max : undefined;
  if (lower !== undefined && upper !== undefined) {
    return `${lower} – ${upper}`;
  }
  if (lower !== undefined) {
    return `${lower}+`;
  }
  if (upper !== undefined) {
    return `≤ ${upper}`;
  }
  return null;
}

export function RangeSubmenu({
  group,
  clearLabel,
}: {
  group: FilterRangeGroup;
  clearLabel: string;
}) {
  const rangeValue = formatRangeValue(group.min, group.max);
  const triggerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  return (
    <DropdownMenuSub onOpenChange={setOpen} open={open}>
      <DropdownMenuSubTrigger ref={triggerRef}>
        <span className="flex-1">{group.label}</span>
        {rangeValue ? (
          <span className="text-muted-foreground text-xs">{rangeValue}</span>
        ) : null}
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent
          className={group.submenuClassName ?? "w-56"}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            setOpen(false);
            triggerRef.current?.focus();
          }}
        >
          <RangeFilterContent clearLabel={clearLabel} group={group} />
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

export function RangeFilterContent({
  group,
  clearLabel,
}: {
  group: FilterRangeGroup;
  clearLabel: string;
}) {
  const active = group.min !== undefined || group.max !== undefined;
  const minInputId = `${group.id}-range-min`;
  const maxInputId = `${group.id}-range-max`;
  const minInputRef = useRef<HTMLInputElement>(null);
  const [minDraft, setMinDraft] = useState(toDraft(group.min));
  const [maxDraft, setMaxDraft] = useState(toDraft(group.max));

  useEffect(() => setMinDraft(toDraft(group.min)), [group.min]);
  useEffect(() => setMaxDraft(toDraft(group.max)), [group.max]);

  const commit = () =>
    group.onChange({
      min: parseRangeInput(minDraft),
      max: parseRangeInput(maxDraft),
    });
  const commitKey = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      commit();
    }
  };

  return (
    <>
      <RangeAutoFocus inputRef={minInputRef} />
      <div className="flex flex-col gap-2 px-2 py-1.5">
        <div className="flex items-center gap-2">
          <div className="flex flex-1 flex-col gap-1">
            <Label className="text-muted-foreground text-xs" htmlFor={minInputId}>
              Min
            </Label>
            <Input
              className="h-8"
              id={minInputId}
              inputMode="numeric"
              onBlur={commit}
              onChange={(event) => setMinDraft(event.target.value)}
              onKeyDown={commitKey}
              placeholder={group.minPlaceholder}
              ref={minInputRef}
              type="text"
              value={minDraft}
            />
          </div>
          <div className="flex flex-1 flex-col gap-1">
            <Label className="text-muted-foreground text-xs" htmlFor={maxInputId}>
              Max
            </Label>
            <Input
              className="h-8"
              id={maxInputId}
              inputMode="numeric"
              onBlur={commit}
              onChange={(event) => setMaxDraft(event.target.value)}
              onKeyDown={commitKey}
              placeholder={group.maxPlaceholder ?? "Any"}
              type="text"
              value={maxDraft}
            />
          </div>
        </div>
        {active ? (
          <Button
            className="h-7 self-start px-2"
            onClick={() => group.onChange({ min: undefined, max: undefined })}
            size="sm"
            type="button"
            variant="ghost"
          >
            {clearLabel}
          </Button>
        ) : null}
      </div>
    </>
  );
}

function RangeAutoFocus({
  inputRef,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  useEffect(() => {
    const handle = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(handle);
  }, [inputRef]);
  return null;
}

function toDraft(value: number | undefined): string {
  return value === undefined ? "" : String(value);
}
