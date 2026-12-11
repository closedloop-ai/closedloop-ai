export type ReconciledEvidence<Value> = {
  values: Value[];
  conflicted: boolean;
};

export function reconcileByIdentity<Value>(
  values: readonly Value[],
  keyFor: (value: Value) => string
): ReconciledEvidence<Value> {
  const deduped = new Map<string, Value>();
  const conflictedKeys = new Set<string>();
  let conflicted = false;
  for (const value of values) {
    const key = keyFor(value);
    if (!key) {
      conflicted = true;
      continue;
    }
    if (conflictedKeys.has(key)) {
      continue;
    }
    const existing = deduped.get(key);
    if (existing === undefined) {
      deduped.set(key, value);
      continue;
    }
    if (stableValue(existing) !== stableValue(value)) {
      conflicted = true;
      conflictedKeys.add(key);
      deduped.delete(key);
    }
  }
  return { values: [...deduped.values()], conflicted };
}

function stableValue(value: unknown): string {
  return JSON.stringify(value, Object.keys(value as object).sort());
}

export function memoizePerEvidenceArray<Input extends object, Result>(
  derive: (input: Input) => Result
): (input: Input) => Result {
  const memo = new WeakMap<Input, Result>();
  return (input: Input) => {
    const cached = memo.get(input);
    if (cached !== undefined) {
      return cached;
    }
    const result = derive(input);
    memo.set(input, result);
    return result;
  };
}
