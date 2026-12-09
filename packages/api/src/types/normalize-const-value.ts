export function normalizeConstValue<Value extends string>(
  value: unknown,
  values: Record<string, Value> & { Unknown: Value }
): Value {
  const knownValues = Object.values(values) as Value[];
  const matchedValue =
    typeof value === "string"
      ? knownValues.find((knownValue) => knownValue === value)
      : undefined;
  return matchedValue ?? values.Unknown;
}
