"use client";

import { cn } from "@closedloop-ai/design-system/lib/utils";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

type SectionHeaderProps = {
  title: string;
  children?: ReactNode;
  isOpen?: boolean;
  onToggle?: () => void;
};

export function SectionHeader({
  title,
  children,
  isOpen,
  onToggle,
}: Readonly<SectionHeaderProps>) {
  const showToggle = onToggle !== undefined && isOpen !== undefined;

  return (
    <div className="flex h-12 items-center gap-2 border-b py-2">
      {showToggle ? (
        <button
          aria-expanded={isOpen}
          className={cn(
            "flex shrink-0 items-center gap-2",
            SECTION_HEADER_TOGGLE_CLASS
          )}
          onClick={onToggle}
          type="button"
        >
          <span className="font-semibold text-lg">{title}</span>
          {isOpen ? (
            <ChevronDownIcon className="h-4 w-4" />
          ) : (
            <ChevronRightIcon className="h-4 w-4" />
          )}
        </button>
      ) : (
        <span className="shrink-0 font-semibold text-lg">{title}</span>
      )}
      <div className="min-w-0 flex-1" />
      {children ? (
        <div className="flex shrink-0 items-center gap-2">{children}</div>
      ) : null}
    </div>
  );
}

export const SECTION_HEADER_TOGGLE_CLASS =
  "-mx-1.5 -my-1 rounded-sm px-1.5 py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";
