import { PINNED_LEAD_UTILITY_TRACK_WIDTH } from "@closedloop-ai/design-system/lib/grid-table-pin";

export const GRID_TABLE_V2_FAVORITE_TRACK = PINNED_LEAD_UTILITY_TRACK_WIDTH;
export const GRID_TABLE_V2_ADD_FIELD_TRACK = "40px";

export const GRID_TABLE_V2_NARROW_LEADING_LABEL = "Name";

export const GRID_TABLE_V2_DEFAULT_LEADING_LABEL = "Name";

export const GRID_TABLE_V2_LONG_PRESS_MS = 500;

/**
 * A touch long-press is the row's own gesture in both layouts (ISS-14491
 * Q-012), so a coarse pointer gets no text selection or iOS callout on the
 * row; text fields inside it stay selectable and editable.
 */
export const GRID_TABLE_V2_ROW_TOUCH_PRESS_CLASS =
  "pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none] pointer-coarse:[&_input]:select-text pointer-coarse:[&_textarea]:select-text pointer-coarse:[&_[contenteditable=true]]:select-text";
