export const MAX_USABLE_COLUMN_WIDTH_PX = 10_000;

export function isUsableColumnWidth(width: number): boolean {
  return (
    Number.isFinite(width) && width > 0 && width <= MAX_USABLE_COLUMN_WIDTH_PX
  );
}

export const ARTIFACT_IDENTITY_COLUMN_WIDTH_PX = 280;
