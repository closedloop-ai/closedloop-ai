export function isLocEnriched(row: {
  additions: number | null;
  deletions: number | null;
}): row is { additions: number; deletions: number } {
  return row.additions !== null && row.deletions !== null;
}
