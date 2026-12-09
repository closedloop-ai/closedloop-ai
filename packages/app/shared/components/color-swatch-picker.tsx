"use client";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/design-system/components/ui/popover";
import { cn } from "@repo/design-system/lib/utils";

export type ColorSwatch<Name extends string = string> = {
  name: Name;
  colorClass: string;
};

export type ColorSwatchPickerProps<Name extends string = string> = {
  palette: readonly ColorSwatch<Name>[];
  triggerColorClass: string;
  triggerLabel: string;
  selectedName: Name | null;
  onSelect: (name: Name) => void;
  columns: number;
  disabled?: boolean;
};

export function ColorSwatchPicker<Name extends string = string>({
  palette,
  triggerColorClass,
  triggerLabel,
  selectedName,
  onSelect,
  columns,
  disabled,
}: Readonly<ColorSwatchPickerProps<Name>>) {
  return (
    <Popover>
      <PopoverTrigger asChild disabled={disabled}>
        <button
          aria-label={triggerLabel}
          className="flex h-6 w-6 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50"
          disabled={disabled}
          type="button"
        >
          <span className={cn("h-4 w-4 rounded-full", triggerColorClass)} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <ColorSwatchGrid
          columns={columns}
          onSelect={onSelect}
          palette={palette}
          selectedName={selectedName}
        />
      </PopoverContent>
    </Popover>
  );
}

export type ColorSwatchGridProps<Name extends string = string> = Pick<
  ColorSwatchPickerProps<Name>,
  "palette" | "selectedName" | "onSelect" | "columns"
>;

export function ColorSwatchGrid<Name extends string = string>({
  palette,
  selectedName,
  onSelect,
  columns,
}: Readonly<ColorSwatchGridProps<Name>>) {
  return (
    <div
      className="grid gap-1"
      style={{
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
      }}
    >
      {palette.map(({ name, colorClass }) => (
        <button
          aria-label={name}
          className={cn(
            "h-5 w-5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
            colorClass,
            selectedName === name && "ring-2 ring-ring ring-offset-1"
          )}
          key={name}
          onClick={() => onSelect(name)}
          type="button"
        />
      ))}
    </div>
  );
}
