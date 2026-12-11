
export const PRIORITY_VALUES_HIGHEST_FIRST = [
  "URGENT",
  "HIGH",
  "MEDIUM",
  "LOW",
] as const;
export type PriorityValue = (typeof PRIORITY_VALUES_HIGHEST_FIRST)[number];

export const PRIORITY_VALUES_LOWEST_FIRST = [
  "LOW",
  "MEDIUM",
  "HIGH",
  "URGENT",
] as const satisfies readonly PriorityValue[];

export const PRIORITY_RANK_NONE = PRIORITY_VALUES_HIGHEST_FIRST.length;

export const PRIORITY_LABEL_NONE = "No priority";
export const PRIORITY_LABEL_UNKNOWN = "Unknown priority";

export const PRIORITY_LABELS = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  URGENT: "Urgent",
} as const satisfies Readonly<Record<PriorityValue, string>>;

export const PRIORITY_PRESENTATION_RANK = {
  URGENT: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
} as const satisfies Readonly<Record<PriorityValue, number>>;

export function isPriorityValue(value: string): value is PriorityValue {
  return Object.hasOwn(PRIORITY_PRESENTATION_RANK, value);
}

export function priorityRank(priority: string | null | undefined): number {
  if (!priority) {
    return PRIORITY_RANK_NONE;
  }
  return isPriorityValue(priority)
    ? PRIORITY_PRESENTATION_RANK[priority]
    : PRIORITY_RANK_NONE;
}

export function comparePriorityByRank(
  left: string | null | undefined,
  right: string | null | undefined
): number {
  return priorityRank(left) - priorityRank(right);
}

export function priorityLabel(priority: string | null | undefined): string {
  if (priority == null) {
    return PRIORITY_LABEL_NONE;
  }
  if (!isPriorityValue(priority)) {
    return PRIORITY_LABEL_UNKNOWN;
  }
  return PRIORITY_LABELS[priority];
}
