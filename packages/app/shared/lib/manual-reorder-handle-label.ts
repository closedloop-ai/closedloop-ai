const MANUAL_REORDER_HANDLE_LABEL_PREFIX = "Drag to move ";

export const MANUAL_REORDER_HANDLE_NAME_PATTERN = new RegExp(
  `^${MANUAL_REORDER_HANDLE_LABEL_PREFIX}.+$`
);

export function manualReorderHandleLabel(rowLabel: string): string {
  return `${MANUAL_REORDER_HANDLE_LABEL_PREFIX}${rowLabel}`;
}
