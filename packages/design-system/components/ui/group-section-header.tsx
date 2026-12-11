"use client";

import { cn } from "@closedloop-ai/design-system/lib/utils";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

type GroupSectionHeaderProps = Readonly<{
  icon: ReactNode;
  label: string;
  count?: number;
  isContinued?: boolean;
  isOpen: boolean;
  onToggle: () => void;
  className?: string;
  /**
   * ISS-14493 IL-29: keep the chevron, label and count at the scroller's left
   * edge while the band scrolls sideways, as the pinned name column does
   * (Asana precedent, observed 2026-11-19). The inset the label rests at is
   * `--group-label-inset`, so a caller indents through that variable.
   */
  pinLabel?: boolean;
}>;

export function GroupSectionHeader({
  icon,
  label,
  count,
  isContinued,
  isOpen,
  onToggle,
  className,
  pinLabel = false,
}: GroupSectionHeaderProps) {
  const content = (
    <>
      {isOpen ? (
        <ChevronDownIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
      ) : (
        <ChevronRightIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
      )}
      {icon}
      <span className="min-w-0 truncate">{label}</span>
      {isContinued ? (
        <span className="shrink-0 text-muted-foreground text-xs">
          (continued)
        </span>
      ) : null}
      {count === undefined ? null : (
        <span className="shrink-0 text-muted-foreground text-xs">{count}</span>
      )}
    </>
  );
  return (
    <button
      aria-expanded={isOpen}
      className={cn(
        "flex w-full items-center gap-2.5 border-b bg-muted/50 py-2.5 pr-4 pl-3.5 font-medium text-sm hover:bg-accent/50 data-[group-drop=target]:bg-accent/40 data-[group-drop=target]:ring-2 data-[group-drop=target]:ring-ring data-[group-drop=target]:ring-inset",
        pinLabel &&
          "pl-(--group-label-inset) [--group-label-inset:--spacing(3.5)]",
        className
      )}
      data-grid-group-toggle=""
      onClick={onToggle}
      type="button"
    >
      {pinLabel ? (
        <span
          className="sticky left-(--group-label-inset) flex min-w-0 items-center gap-2.5"
          data-group-label-pinned=""
        >
          {content}
        </span>
      ) : (
        content
      )}
    </button>
  );
}
