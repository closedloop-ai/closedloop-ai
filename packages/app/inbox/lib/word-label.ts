const UNDERSCORE_OR_SPACE = /[_\s]+/;

export function wordLabel(value: string): string {
  return value
    .toLowerCase()
    .split(UNDERSCORE_OR_SPACE)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
