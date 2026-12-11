"use client";

import { cn } from "@closedloop-ai/design-system/lib/utils";
import { TableBulkActionBarInFlowContext } from "@closedloop-ai/design-system/lib/table-bulk-action-bar-layout";
import { type ReactNode, useContext } from "react";
import { type CountNoun, pluralize } from "@closedloop-ai/design-system/lib/count-noun";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

export function TableBulkActionBar({
  actionLabel,
  actions,
  className,
}: {
  actionLabel: string;
  actions: ReactNode;
  className?: string;
}) {
  const inFlow = useContext(TableBulkActionBarInFlowContext);
  return (
    <div
      className={
        inFlow
          ? "contents md:flex md:shrink-0 md:justify-center md:px-4 md:py-3"
          : "contents"
      }
    >
      <div
        aria-label={actionLabel}
        className={cn(
          "z-50 flex h-14 items-center overflow-x-auto rounded-xl bg-foreground px-2 text-background shadow-lg md:gap-1 md:rounded-full md:px-4",
          inFlow
            ? "fixed bottom-16 left-1/2 max-w-[calc(100vw-2rem)] -translate-x-1/2 md:relative md:bottom-auto md:left-auto md:max-w-full md:translate-x-0"
            : "fixed bottom-16 left-1/2 max-w-[calc(100vw-2rem)] -translate-x-1/2 md:bottom-8",
          className
        )}
        role="toolbar"
      >
        <span className="shrink-0 whitespace-nowrap px-2 font-medium text-xs md:min-w-44 md:px-3 md:text-sm">
          {actionLabel}
        </span>
        {actions}
      </div>
    </div>
  );
}

export function TableBulkActionButton({
  children,
  className,
  disabled,
  label,
  onClick,
  pressed,
}: {
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  label: string;
  onClick: () => void;
  pressed?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={label}
          aria-pressed={pressed}
          className={cn(TABLE_BULK_ACTION_BUTTON_CLASS_NAME, className)}
          disabled={disabled}
          onClick={onClick}
          type="button"
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export const TABLE_BULK_ACTION_BUTTON_CLASS_NAME =
  "flex size-10 shrink-0 items-center justify-center rounded-full text-background/85 transition-colors hover:bg-background/10 hover:text-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-background/70 disabled:pointer-events-none disabled:opacity-50 [&>svg]:size-[18px]";

export function TableSelectionAnnouncer({
  count,
  noun,
}: {
  count: number;
  noun: CountNoun;
}) {
  const announcement =
    count === 0
      ? `No ${pluralize(noun, 0)} selected`
      : `${count} ${pluralize(noun, count)} selected`;
  return (
    <output
      aria-label={announcement}
      aria-live="polite"
      className="sr-only"
    >
      {announcement}
    </output>
  );
}
