export function requestKeyFor(scheme: string, recordId: string): string {
  return `${scheme}:${recordId}`;
}
