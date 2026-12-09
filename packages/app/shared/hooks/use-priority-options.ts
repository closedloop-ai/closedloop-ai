"use client";

import type { Priority } from "@repo/api/src/types/common";
import { PRIORITY_OPTIONS_HIGHEST_FIRST } from "@repo/app/shared/lib/priority-constants";

export function usePriorityOptions(): readonly Priority[] {
  return PRIORITY_OPTIONS_HIGHEST_FIRST;
}
