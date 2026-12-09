export function describeFault(error: unknown): string {
  return error instanceof Error ? error.message : typeof error;
}
