import { isRecord } from "@repo/lib/harness/type-guards";

export function patchCachedArtifactField<T>(
  value: T,
  artifactId: string,
  field: string,
  next: unknown
): T {
  return patchValue(value, artifactId, field, next, 0) as T;
}

function patchValue(
  value: unknown,
  artifactId: string,
  field: string,
  replacement: unknown,
  depth: number
): unknown {
  if (depth > CACHED_FIELD_SCAN_MAX_DEPTH) {
    return value;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const patched = patchValue(
        item,
        artifactId,
        field,
        replacement,
        depth + 1
      );
      changed ||= patched !== item;
      return patched;
    });
    return changed ? next : value;
  }
  if (!isRecord(value)) {
    return value;
  }
  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    const patched = patchValue(
      child,
      artifactId,
      field,
      replacement,
      depth + 1
    );
    changed ||= patched !== child;
    next[key] = patched;
  }
  if (
    isTargetRecord(value, artifactId) &&
    Object.hasOwn(value, field) &&
    value[field] !== replacement
  ) {
    next[field] = replacement;
    changed = true;
  }
  return changed ? next : value;
}

function isTargetRecord(
  record: Record<string, unknown>,
  artifactId: string
): boolean {
  return record.id === artifactId || record.artifactId === artifactId;
}

const CACHED_FIELD_SCAN_MAX_DEPTH = 8;
