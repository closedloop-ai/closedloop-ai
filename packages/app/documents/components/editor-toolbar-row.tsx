import { cn } from "@repo/design-system/lib/utils";
import type { ReactNode } from "react";

type EditorToolbarRowProps = {
  leftContent?: ReactNode;
  rightContent?: ReactNode;
  className?: string;
};

export function EditorToolbarRow({
  leftContent,
  rightContent,
  className,
}: EditorToolbarRowProps) {
  return (
    <div
      className={cn(
        "sticky top-0 z-10 flex shrink-0 flex-wrap items-start gap-2 border-b bg-background px-4 py-2",
        className
      )}
    >
      <div
        className="flex flex-[1_1_0%] flex-wrap items-center gap-2"
        data-toolbar-row-left=""
      >
        {leftContent}
      </div>
      <div
        className="flex shrink-0 items-center gap-2"
        data-toolbar-row-right=""
      >
        {rightContent}
      </div>
    </div>
  );
}
