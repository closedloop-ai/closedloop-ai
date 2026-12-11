"use client";


import { Button } from "@closedloop-ai/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@closedloop-ai/design-system/components/ui/dropdown-menu";
import { Switch } from "@closedloop-ai/design-system/components/ui/switch";
import { PlusIcon, RotateCcwIcon, Settings2Icon } from "lucide-react";
import type { ReactNode } from "react";
import type { TableToggleOption } from "./table-toolbar-model";

export function TableOptionsMenu({
  align = "start",
  columns,
  trailing,
  metrics,
  onAddField,
  onToggleColumn,
  onToggleMetric,
  visibleColumnIds,
  visibleMetricKeys,
}: {
  align?: "start" | "center" | "end";
  columns: readonly TableToggleOption[];
  onAddField?: () => void;
  trailing?: ReactNode;
  metrics?: readonly TableToggleOption[];
  onToggleColumn: (columnId: string) => void;
  onToggleMetric?: (metricKey: string) => void;
  visibleColumnIds: ReadonlySet<string>;
  visibleMetricKeys?: ReadonlySet<string>;
}) {
  const hasMetrics = metrics !== undefined && metrics.length > 0;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline">
          <Settings2Icon />
          Options
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        collisionPadding={8}
        className="max-h-[min(var(--radix-dropdown-menu-content-available-height),60vh,620px)] w-72 overflow-y-auto p-2"
      >
        {hasMetrics ? (
          <>
            <DropdownMenuLabel className="text-muted-foreground">
              Summary cards
            </DropdownMenuLabel>
            {metrics.map((metric) => (
              <TableOptionsSwitchRow
                checked={visibleMetricKeys?.has(metric.key) ?? false}
                key={metric.key}
                label={metric.label}
                onChange={() => onToggleMetric?.(metric.key)}
              />
            ))}
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuLabel className="text-muted-foreground">
          Show / hide columns
        </DropdownMenuLabel>
        {columns.map((column) => (
          <TableOptionsSwitchRow
            checked={visibleColumnIds.has(column.key)}
            key={column.key}
            label={column.label}
            onChange={() => onToggleColumn(column.key)}
          />
        ))}
        {onAddField ? <TableAddFieldMenuItem onSelect={onAddField} /> : null}
        {trailing}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TableOptionsSwitchRow({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: () => void;
}) {
  return (
    <DropdownMenuItem
      className="pl-2"
      onSelect={(event) => {
        event.preventDefault();
        onChange();
      }}
    >
      <span className="flex-1 truncate">{label}</span>
      <Switch checked={checked} className="pointer-events-none" />
    </DropdownMenuItem>
  );
}

export function TableAddFieldMenuItem({ onSelect }: { onSelect: () => void }) {
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={onSelect}>
        <PlusIcon />
        Add field
      </DropdownMenuItem>
    </>
  );
}

export function TableResetViewMenuItem({
  label = DEFAULT_RESET_VIEW_LABEL,
  onSelect,
}: {
  label?: string;
  onSelect: () => void;
}) {
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={onSelect}>
        <RotateCcwIcon />
        {label}
      </DropdownMenuItem>
    </>
  );
}

const DEFAULT_RESET_VIEW_LABEL = "Reset view";
