export function resolveSideTarget<T>({
  selectedId,
  selected,
  preview,
}: {
  selectedId: string | null;
  selected: T | null;
  preview: T | null;
}): T | null {
  return selectedId === null ? preview : selected;
}
