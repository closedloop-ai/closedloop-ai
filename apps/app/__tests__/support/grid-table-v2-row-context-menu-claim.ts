/**
 * ISS-14491 moved one row menu, the artifact list's, to a right click. Every
 * other GridTableV2 mount keeps the row actions it already ships, if any.
 */
export const NO_ROW_CONTEXT_MENU = {
  notSupported:
    "This table opens no floating row menu: ISS-14491 moved only the artifact list's row menu to a right click, and this table keeps whatever row actions it already ships.",
} as const;
