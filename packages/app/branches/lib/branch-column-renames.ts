const BRANCH_RENAMED_COLUMN_IDS: Readonly<Record<string, string>> = {};

export function normalizeBranchColumnId(columnId: string): string {
  return Object.hasOwn(BRANCH_RENAMED_COLUMN_IDS, columnId)
    ? BRANCH_RENAMED_COLUMN_IDS[columnId]
    : columnId;
}

export function normalizeBranchColumnIds(
  columnIds: readonly string[]
): string[] {
  return columnIds.map(normalizeBranchColumnId);
}

export function normalizeStoredBranchSortKey(value: unknown): unknown {
  return typeof value === "string" ? normalizeBranchColumnId(value) : value;
}

export function normalizeBranchColumnWidths(
  columnWidths: Readonly<Record<string, number>>
): Record<string, number> {
  const normalized: Record<string, number> = {};
  for (const [columnId, width] of Object.entries(columnWidths)) {
    const resolved = normalizeBranchColumnId(columnId);
    if (resolved === columnId || !Object.hasOwn(normalized, resolved)) {
      normalized[resolved] = width;
    }
  }
  return normalized;
}
