const LABEL_SEPARATOR_PATTERN = /[-_:]/;

export function labelize(value: string): string {
  return value
    .split(LABEL_SEPARATOR_PATTERN)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}
