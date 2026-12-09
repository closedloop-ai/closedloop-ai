"use client";

import {
  FIRST_TREE_LEVEL,
  type GridTreeRowMeta,
} from "@closedloop-ai/design-system/lib/grid-table-v2-tree";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";


















export function GridTableV2TreeLead({
  children,
  className,
  collapseLabel = DEFAULT_COLLAPSE_LABEL,
  compact = false,
  collapsesOnScroll = false,
  declaresExpandedState = false,
  expandLabel = DEFAULT_EXPAND_LABEL,
  onToggle,
  reserveDisclosureTrack = true,
  tree,
}: {
  children: ReactNode;

  className?: string;

  collapseLabel?: string;

  compact?: boolean;
  /** Reclaims the tree indent as the pinned lead gets narrower. */
  collapsesOnScroll?: boolean;









  declaresExpandedState?: boolean;

  expandLabel?: string;
  onToggle: (expanded: boolean) => void;




  reserveDisclosureTrack?: boolean;
  tree: GridTreeRowMeta;
}) {
  const disclosure = tree.hasChildren ? (
    <button
      aria-expanded={declaresExpandedState ? tree.isExpanded : undefined}
      aria-label={tree.isExpanded ? collapseLabel : expandLabel}


      className={cn(
        "flex size-icon-lg shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        compact ? "touch:min-h-tap-min" : "touch:size-tap-min"
      )}
      data-grid-tree-disclosure=""
      onClick={(event) => {
        event.stopPropagation();
        onToggle(!tree.isExpanded);
      }}
      type="button"
    >
      {tree.isExpanded ? (
        <ChevronDownIcon className="size-icon-sm" />
      ) : (
        <ChevronRightIcon className="size-icon-sm" />
      )}
    </button>
  ) : null;
  const indent = buildTreeIndentStyle(
    tree.level,
    compact ? TreeIndentStep.Control : TreeIndentStep.Track
  );
  return (
    <div
      className={cn(
        "relative flex min-w-0 items-center",


        compact ? "gap-0" : "gap-density-cozy",
        className
      )}
      data-grid-tree-lead=""
      style={
        collapsesOnScroll && indent?.paddingInlineStart
          ? { paddingInlineStart: `var(--grid-lead-visible-indent, max(0px, calc(${indent.paddingInlineStart} - var(--grid-lead-shift, 0px))))` }
          : indent
      }
    >
      {disclosure ??
        (compact || !reserveDisclosureTrack ? null : (

          <span
            aria-hidden="true"
            className="size-icon-lg shrink-0"
            data-grid-tree-placeholder=""
          />
        ))}
      {

                                                     }
      <div className="flex min-w-0 flex-1 flex-col justify-center">
        {children}
      </div>
    </div>
  );
}






const DEFAULT_EXPAND_LABEL = "Expand row";
const DEFAULT_COLLAPSE_LABEL = "Collapse row";

/**
 * Lineage indent for one level, or no style at all at the root — so a treegrid
 * whose rows are all roots carries no indentation declaration to inspect.
 *
 * - `Track` (wide rows) indents one full control track per level: the
 *   disclosure box plus its gap, read from the tokens that lay that track out.
 *   Sizing it to the glyph instead lands a child's chevron inside its parent's
 *   gap.
 * - `Control` (compact rows) indents one disclosure box per level. Compact
 *   rows put no gap after the control, so a child's lead content starts exactly
 *   under its parent's lead content and never to its left.
 *
 * A `calc()` rather than a per-depth utility class because depth is row data,
 * and a fixed ladder of classes would cap the depth this primitive supports at
 * whatever the ladder happened to enumerate.
 */
export function buildTreeIndentStyle(
  level: number,
  step: TreeIndentStep = TreeIndentStep.Track
): CSSProperties | undefined {
  if (level <= FIRST_TREE_LEVEL) {
    return;
  }
  const depth = level - FIRST_TREE_LEVEL;
  return {
    paddingInlineStart: `calc(${TREE_INDENT_STEP_SIZE[step]} * ${depth})`,
  };
}

export const TreeIndentStep = {
  Track: "track",
  Control: "control",
} as const;
export type TreeIndentStep =
  (typeof TreeIndentStep)[keyof typeof TreeIndentStep];

const TREE_INDENT_STEP_SIZE: Record<TreeIndentStep, string> = {
  [TreeIndentStep.Track]: "(var(--icon-lg) + var(--density-cozy))",
  [TreeIndentStep.Control]: "var(--icon-lg)",
};
