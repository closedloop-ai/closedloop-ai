"use client";

import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { GenericArtifact } from "../fixtures";

const HIERARCHY_INDENT_CLASSES = ["", "ps-6", "ps-12", "ps-18"] as const;

function indentClassForDepth(depth: number): string {
  return (
    HIERARCHY_INDENT_CLASSES[
      Math.min(Math.max(depth, 0), HIERARCHY_INDENT_CLASSES.length - 1)
    ] ?? ""
  );
}

export function ArtifactHierarchyLead({
  artifact,
  children,
  depth,
  expanded,
  hasChildren,
  onToggleExpanded,
  reorderControl,
  reserveExpanderSpace = true,
}: {
  artifact: GenericArtifact;
  children: ReactNode;
  depth: number;
  expanded: boolean;
  hasChildren: boolean;
  onToggleExpanded: (artifactId: string) => void;
  reorderControl?: ReactNode;
  reserveExpanderSpace?: boolean;
}) {
  const ExpandIcon = expanded ? ChevronDownIcon : ChevronRightIcon;
  return (
    <div className="flex min-w-0 items-center">
      {reorderControl}
      <div
        className={`flex min-w-0 flex-1 items-center ${indentClassForDepth(depth)}`}
      >
        {depth > 0 ? (
          <span className="sr-only">{`Level ${depth + 1}`}</span>
        ) : null}
        {hasChildren ? (
          <button
            aria-expanded={expanded}
            aria-label={`${expanded ? "Collapse" : "Expand"} ${artifact.slug}`}
            className="mr-1 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-preserve-artifact-selection=""
            onClick={(event) => {
              event.stopPropagation();
              onToggleExpanded(artifact.id);
            }}
            type="button"
          >
            <ExpandIcon className="size-4" />
          </button>
        ) : (
          reserveExpanderSpace && (
            <span aria-hidden className="mr-1 size-5 shrink-0" />
          )
        )}
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </div>
  );
}
