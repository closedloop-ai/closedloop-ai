
const PINNED_CELL_BASE_CLASS =
  "sticky z-[var(--z-pinned-column)] h-full bg-[var(--grid-table-surface,var(--background))]";

export const PINNED_LEAD_CELL_CLASS = `${PINNED_CELL_BASE_CLASS} left-0`;

export const PINNED_LEAD_AFTER_UTILITY_CELL_CLASS = PINNED_CELL_BASE_CLASS;

export const PINNED_LEAD_UTILITY_CELL_CLASS = PINNED_LEAD_CELL_CLASS;

export const PINNED_HEADER_STACKING_CLASS = "z-[var(--z-pinned-header)]";

export const PINNED_HEADER_RULE_CLASS = "border-b";

export const PINNED_LEAD_UTILITY_TRACK_WIDTH = "36px";

export const PINNED_LEAD_EDGE_CLASS =
  "after:pointer-events-none after:absolute after:inset-y-0 after:-right-px after:w-px after:bg-border";

export const PINNED_LEAD_TINT_CLASS =
  "before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:content-['']";

export const PINNED_LEAD_HOVER_TINT_CLASS = "group-hover:before:bg-muted/40";

export const PINNED_LEAD_HEADER_HOVER_TINT_CLASS =
  "before:transition-colors hover:before:bg-muted/40";

export const PINNED_LEAD_SELECTED_TINT_CLASS = "before:bg-primary/10";

export const ROW_HOVER_TINT_CLASS = "hover:bg-muted/40";

export const ROW_SELECTED_TINT_CLASS = "bg-primary/10 hover:bg-primary/10";

/**
 * The row and pinned-lead tints while the row's context menu is open: the
 * hover token held, so the right-clicked row stays marked once the pointer
 * moves into the menu. Literals for the same reason as the hover pair above.
 */
export const ROW_CONTEXT_MENU_OPEN_TINT_CLASS =
  "data-[context-menu=open]:bg-muted/40";
export const PINNED_LEAD_CONTEXT_MENU_OPEN_TINT_CLASS =
  "group-data-[context-menu=open]:before:bg-muted/40";

/**
 * The shared tint overlay for both halves of a pinned leading region.
 *
 * The utility and identity cells sit side by side, so they must select the
 * same row-state tint or one row reads as two differently shaded cells.
 */
export function pinnedLeadTintClasses(
  selected: boolean
): readonly string[] {
  return [
    PINNED_LEAD_TINT_CLASS,
    ...(selected
      ? [PINNED_LEAD_SELECTED_TINT_CLASS]
      : [PINNED_LEAD_HOVER_TINT_CLASS, PINNED_LEAD_CONTEXT_MENU_OPEN_TINT_CLASS]),
  ];
}

const LEADING_TRACK_PATTERN = /^\s*([^\s(]+(?:\([^)]*\))?)/;

const CSS_LENGTH_PATTERN = /^-?(?:\d+|\d*\.\d+)(?:px|rem|em|ch|vw|vmin|vmax)$/;

export function resolveLeadingUtilityPinOffset(
  gridTemplateColumns: string
): string {
  const leadingTrack = LEADING_TRACK_PATTERN.exec(gridTemplateColumns)?.[1];
  if (leadingTrack !== undefined && CSS_LENGTH_PATTERN.test(leadingTrack)) {
    return leadingTrack;
  }
  return PINNED_LEAD_UTILITY_TRACK_WIDTH;
}
