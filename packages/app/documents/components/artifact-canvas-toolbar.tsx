"use client";

import { EditorToolbarRow } from "@repo/app/documents/components/editor-toolbar-row";
import { cn } from "@repo/design-system/lib/utils";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function ArtifactCanvasToolbar({
  className,
  editBar,
  editBarClassName,
  edgeToEdge = false,
  label,
  left,
  publish,
  right,
}: Readonly<{
  className?: string;
  editBar?: ReactNode;
  editBarClassName?: string;
  edgeToEdge?: boolean;
  label: string;
  left: ReactNode;
  publish?: ReactNode;
  right?: ReactNode;
}>) {
  return (
    <section
      aria-label={label}
      className={cn(
        "sticky top-0 z-10",
        edgeToEdge && "-mx-5 -mt-4",
        className
      )}
    >
      <EditorToolbarRow
        className="gap-1.5 px-3"
        leftContent={left}
        rightContent={
          right || publish ? (
            <>
              {right}
              {publish}
            </>
          ) : null
        }
      />
      {editBar ? (
        <div className={editBarClassName}>
          <EditorToolbarRow
            className="gap-1.5 px-3"
            leftContent={
              <div aria-label={ARTIFACT_EDIT_BAR_LABEL} role="toolbar">
                {editBar}
              </div>
            }
          />
        </div>
      ) : null}
    </section>
  );
}

export function ToolbarField({
  children,
  className,
}: Readonly<{ children: ReactNode; className?: string }>) {
  return (
    <span
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-input-border bg-input px-2 text-sm",
        className
      )}
    >
      {children}
    </span>
  );
}

export function ToolbarSlug({
  icon: Icon,
  slug,
}: Readonly<{ icon: LucideIcon; slug: string }>) {
  return (
    <ToolbarField>
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="font-mono text-muted-foreground text-xs">{slug}</span>
    </ToolbarField>
  );
}

export const ARTIFACT_EDIT_BAR_LABEL = "Edit bar";

export const DOCUMENT_TOOLBAR_LABEL = "Document toolbar";
