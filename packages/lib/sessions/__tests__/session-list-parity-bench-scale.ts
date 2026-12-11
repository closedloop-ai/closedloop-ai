import type { SessionListParityRow } from "./session-list-parity-model";

export const DESKTOP_STORE_SESSIONS = { p50: 2293, p95: 7865 } as const;

export function replicateParityRows(
  rows: readonly SessionListParityRow[],
  count: number
): SessionListParityRow[] {
  const copies = Math.max(1, Math.ceil(count / rows.length));
  return Array.from({ length: copies }, (_, copy) =>
    rows.map((row) => ({ ...row, key: `${row.key}-${copy}` }))
  ).flat();
}
