export function storeIntegrityQuickCheckSql(maxErrors: number): string {
  return `PRAGMA quick_check(${maxErrors})`;
}

export const STORE_INTEGRITY_INDEX_SQL =
  "SELECT name FROM sqlite_master WHERE type = 'index'";
