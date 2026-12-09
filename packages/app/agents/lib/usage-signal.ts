export const UsageSignal = {
  Present: "present",
  None: "none",
  Unknown: "unknown",
} as const;
export type UsageSignal = (typeof UsageSignal)[keyof typeof UsageSignal];

export function resolveUsageSignal(
  sessions: number | null | undefined,
  attributedUsageCount: number
): UsageSignal {
  if (attributedUsageCount > 0) {
    return UsageSignal.Present;
  }
  if (typeof sessions === "number" && Number.isFinite(sessions)) {
    return sessions > 0 ? UsageSignal.Present : UsageSignal.None;
  }
  return UsageSignal.Unknown;
}
