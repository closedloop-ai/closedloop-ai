import { OMITTED_METADATA_KEYS } from "@repo/lib/agent-sessions/metadata-preview";

const METADATA_COLUMN = "metadata";

const SAFE_JSON_PATH_KEY = /^[A-Za-z0-9_]+$/;

export function sessionMetadataSelectExpression(
  omitPreviewStrippedKeys: boolean,
  column: string = METADATA_COLUMN,
  keys: Iterable<string> = OMITTED_METADATA_KEYS
): string {
  if (!omitPreviewStrippedKeys) {
    return column;
  }
  const paths = [...keys];
  if (
    paths.length === 0 ||
    !paths.every((key) => SAFE_JSON_PATH_KEY.test(key))
  ) {
    return column;
  }
  const pathArgs = paths.map((key) => `'$.${key}', 0`).join(", ");
  return `CASE
        WHEN ${column} IS NULL OR json_valid(${column}) = 0 THEN ${column}
        ELSE json_replace(${column}, ${pathArgs})
      END`;
}
