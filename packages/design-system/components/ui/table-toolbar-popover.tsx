"use client";

import { Button } from "@closedloop-ai/design-system/components/ui/button";
import {
  PopoverContent,
  PopoverTrigger,
} from "@closedloop-ai/design-system/components/ui/popover";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { XIcon } from "lucide-react";
import type { ReactNode } from "react";

export function TableToolbarPopoverTrigger({
  active,
  "aria-label": ariaLabel,
  children,
  clearLabel,
  count = 0,
  icon,
  onClear,
}: {
  active: boolean;
  "aria-label"?: string;
  children: ReactNode;
  clearLabel: string;
  count?: number;
  icon: ReactNode;
  onClear?: () => void;
}) {
  const showClear = active && onClear !== undefined;
  return (
    <div className="flex items-center">
      <PopoverTrigger asChild>
        <Button
          aria-label={ariaLabel}
          className={cn(
            "h-8 shadow-none",
            active &&
              "border-primary/20 bg-primary/10 text-primary hover:bg-primary/15",
            showClear && "rounded-r-none"
          )}
          size="sm"
          variant="outline"
        >
          {icon}
          {children}
          {count > 0 ? <TableToolbarCountBadge count={count} /> : null}
        </Button>
      </PopoverTrigger>
      {showClear ? (
        <button
          aria-label={clearLabel}
          className="flex h-8 w-8 items-center justify-center rounded-r-md border border-primary/20 border-l-0 bg-primary/10 text-primary transition-colors hover:bg-primary/20"
          onClick={onClear}
          type="button"
        >
          <XIcon className="size-4" />
        </button>
      ) : null}
    </div>
  );
}

export function TableToolbarCountBadge({ count }: { count: number }) {
  return (
    <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-medium text-[10px] text-primary-foreground leading-none tabular-nums">
      {count}
    </span>
  );
}

export function TableToolbarPopoverContent({
  align = "end",
  children,
  className,
  clearLabel = "Clear",
  onClear,
  onOpenAutoFocus,
  showHeader = true,
  title,
}: {
  align?: "start" | "center" | "end";
  children: ReactNode;
  className?: string;
  clearLabel?: string;
  onClear?: () => void;
  onOpenAutoFocus?: (event: Event) => void;
  showHeader?: boolean;
  title: string;
}) {
  return (
    <PopoverContent
      align={align}
      aria-label={title}
      onOpenAutoFocus={onOpenAutoFocus}
      className={cn(
        "w-[min(38rem,calc(100vw-2rem))] space-y-4 p-5",
        className
      )}
    >
      {showHeader ? (
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-base">{title}</h3>
          {onClear ? (
            <Button onClick={onClear} size="sm" variant="ghost">
              {clearLabel}
            </Button>
          ) : null}
        </div>
      ) : null}
      {children}
    </PopoverContent>
  );
}
