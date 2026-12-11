export function rawKeyInClause(
  rawKeys: string[],
  column = "component_key"
): {
  clause: string;
  params: string[];
} {
  if (rawKeys.length === 0) {
    return { clause: "1 = 0", params: [] };
  }
  const placeholders = rawKeys.map(() => "?").join(", ");
  return {
    clause: `trim(COALESCE(${column}, '')) IN (${placeholders})`,
    params: rawKeys.map((k) => k.trim()),
  };
}

export function versionHashScopeClause(
  fingerprint: string | null,
  column = "component_version_hash"
): {
  clause: string;
  params: string[];
} {
  if (!fingerprint) {
    return { clause: "", params: [] };
  }
  return {
    clause: `\n          AND ${column} = ?`,
    params: [fingerprint],
  };
}
