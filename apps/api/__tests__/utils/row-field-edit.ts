export function refusedRowFields(
  registry: Readonly<Record<string, string>>
): string[] {
  return Object.entries(registry)
    .filter(([key, edit]) => edit !== key)
    .map(([key]) => key);
}
