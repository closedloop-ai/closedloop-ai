export function remountKey(...parts: readonly unknown[]): string {
  return parts.map((part) => JSON.stringify(part)).join("-");
}
