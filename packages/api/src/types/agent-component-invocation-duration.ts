export function invocationDurationFields(
  value: unknown
): AgentComponentInvocationDurationFields {
  if (value === undefined || value === null) {
    return {};
  }
  const durationMs = typeof value === "bigint" ? Number(value) : value;
  if (
    typeof durationMs !== "number" ||
    !Number.isSafeInteger(durationMs) ||
    durationMs < 0
  ) {
    throw new RangeError("Invalid measured invocation duration");
  }
  return { durationMs };
}

export type AgentComponentInvocationDurationFields = {
  durationMs?: number;
};
