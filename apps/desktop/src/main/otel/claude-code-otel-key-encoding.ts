const KEY_PART_LENGTH_DELIMITER = ":";

export function joinKeyParts(parts: readonly (string | undefined)[]): string {
  return parts
    .map((part) => part ?? "")
    .map((part) => `${part.length}${KEY_PART_LENGTH_DELIMITER}${part}`)
    .join("");
}
