"use client";


import { isValidElement, type ReactNode } from "react";
import { Card, CardContent, CardHeader } from "./card";
import type { GridTableColumn } from "./grid-table";
import { cn } from "@closedloop-ai/design-system/lib/utils";

export function GridEmptyValue({
  alignEnd,
  className,
  disabled,
  focusVisible,
  selected,
  title,
}: GridEmptyValueProps = {}) {
  return (
    <span
      className={cn(
        "text-muted-foreground text-sm",
        alignEnd && "ml-auto",
        (disabled || focusVisible || selected) && "rounded-sm",
        disabled && "pointer-events-none opacity-50",
        focusVisible && "ring-2 ring-ring ring-inset",
        selected && "bg-primary/10 text-foreground",
        className
      )}
      aria-disabled={disabled ? true : undefined}
      data-cell-disabled={disabled ? true : undefined}
      data-cell-focus-visible={focusVisible ? true : undefined}
      data-cell-selected={selected ? true : undefined}
      data-slot="grid-empty-value"
      title={title}
    >
      {GRID_EMPTY_VALUE_GLYPH}
    </span>
  );
}

type GridEmptyValueProps = {
  alignEnd?: boolean;
  className?: string;
  disabled?: boolean;
  focusVisible?: boolean;
  selected?: boolean;
  title?: string;
};

export function isEmptyCellValue(value: ReactNode): boolean {
  if (value == null) {
    return true;
  }
  return isValidElement(value) && value.type === GridEmptyValue;
}

export type GridTableCardField = {
  key: string;
  label: string;
  value: ReactNode;
};

export function GridTableCard({
  header,
  fields,
}: {
  header: ReactNode;
  fields: readonly GridTableCardField[];
}) {
  const populatedFields = fields.filter(
    (field) => !isEmptyCellValue(field.value)
  );
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">{header}</CardHeader>
      {populatedFields.length > 0 ? (
        <CardContent className="px-4">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
            {populatedFields.map((field) => (
              <div className="flex min-w-0 flex-col gap-0.5" key={field.key}>
                <dt className={CARD_FIELD_TERM_CLASS}>{field.label}</dt>
                <dd className={CARD_FIELD_VALUE_CLASS}>{field.value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      ) : null}
    </Card>
  );
}

export function buildGridTableCardFields<T>(
  columns: readonly GridTableColumn[],
  excludeIds: ReadonlySet<string>,
  renderCell: (columnId: string, item: T) => ReactNode,
  item: T
): GridTableCardField[] {
  return columns
    .filter((column) => !excludeIds.has(column.id))
    .map((column) => ({
      key: column.id,
      label: cardFieldLabel(column),
      value: renderCell(column.id, item),
    }));
}

export function buildGridTableCardHeaderFields<T>(
  columns: readonly GridTableColumn[],
  includeIds: readonly string[],
  renderCell: (columnId: string, item: T) => ReactNode,
  item: T
): GridTableCardField[] {
  return includeIds
    .map((id) => columns.find((column) => column.id === id))
    .filter((column) => column !== undefined)
    .map((column) => ({
      key: column.id,
      label: cardFieldLabel(column),
      value: renderCell(column.id, item),
    }));
}

export function GridTableCardHeaderFields({
  fields,
}: {
  fields: readonly GridTableCardField[];
}) {
  const populatedFields = fields.filter(
    (field) => field.label !== "" && !isEmptyCellValue(field.value)
  );
  if (populatedFields.length === 0) {
    return null;
  }
  return (
    <dl className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
      {populatedFields.map((field) => (
        <div className="flex min-w-0 items-center gap-1.5" key={field.key}>
          <dt className={CARD_FIELD_TERM_CLASS}>{field.label}</dt>
          <dd className="flex min-w-0 items-center">{field.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function cardFieldLabel(column: GridTableColumn): string {
  return column.label || (column.cardLabel ?? "");
}

const CARD_FIELD_TERM_CLASS = "text-muted-foreground text-xs";
const CARD_FIELD_VALUE_CLASS = "flex min-w-0 items-center text-sm";

export const GRID_EMPTY_VALUE_GLYPH = "—";
