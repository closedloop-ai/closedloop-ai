const GUARDED_BODY_FIELDS = ["name", "status", "projectId"] as const;
type GuardedBodyField = (typeof GUARDED_BODY_FIELDS)[number];

export function firstGuardWithoutItsField(
  pairs: Record<GuardedBodyField, [unknown, unknown]>
): GuardedBodyField | null {
  return (
    GUARDED_BODY_FIELDS.find((field) => {
      const [value, expected] = pairs[field];
      return value === undefined && expected !== undefined;
    }) ?? null
  );
}
