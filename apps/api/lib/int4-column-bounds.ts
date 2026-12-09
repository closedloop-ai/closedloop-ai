import { PR_INT_MAX } from "@repo/api/src/types/session-artifact-link";

export function isStorableInt4Count(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= PR_INT_MAX;
}
