export const ListEmptyReason = {
  Unavailable: "unavailable",
  Filtered: "filtered",
  Empty: "empty",
} as const;
export type ListEmptyReason =
  (typeof ListEmptyReason)[keyof typeof ListEmptyReason];

export type ListEmptyStateSignals = {
  isUnavailable: boolean;
  hasActiveFilters: boolean;
};

export function deriveListEmptyReason(
  signals: ListEmptyStateSignals
): ListEmptyReason {
  if (signals.isUnavailable) {
    return ListEmptyReason.Unavailable;
  }
  if (signals.hasActiveFilters) {
    return ListEmptyReason.Filtered;
  }
  return ListEmptyReason.Empty;
}
