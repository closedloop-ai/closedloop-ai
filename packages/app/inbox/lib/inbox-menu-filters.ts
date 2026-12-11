import type { ArtifactType } from "@repo/api/src/types/artifact";
import type {
  NotificationCategory,
  NotificationType,
} from "@repo/api/src/types/notification";
import {
  NOTIFICATION_FACET_MAX_VALUES,
  type NotificationFilters,
} from "@repo/api/src/types/notification-api";

type Remembered = {
  readonly category: readonly string[];
  readonly type: readonly string[];
  readonly artifactType: readonly string[];
  readonly from: readonly string[];
  readonly projectId: readonly string[];
};

export function menuFilters(
  remembered: Remembered,
  offered: {
    category: readonly NotificationCategory[];
    type: readonly NotificationType[];
    artifactType: readonly ArtifactType[];
  }
): NotificationFilters {
  const category = keptOf(remembered.category, offered.category);
  const type = keptOf(remembered.type, offered.type);
  const artifactType = keptOf(remembered.artifactType, offered.artifactType);
  const from = knownIds(remembered.from, undefined);
  const projectId = knownIds(remembered.projectId, undefined);
  return {
    ...(category ? { category } : {}),
    ...(type ? { type } : {}),
    ...(artifactType ? { artifactType } : {}),
    ...(from.length > 0 ? { from } : {}),
    ...(projectId.length > 0 ? { projectId } : {}),
  };
}

export function knownIds(
  chosen: readonly string[],
  offered: readonly string[] | undefined
): string[] {
  const kept = offered ? chosen.filter((id) => offered.includes(id)) : chosen;
  // Cap accepted: tamsinb, 2026-11-25 - the list route refuses a facet past
  // NOTIFICATION_FACET_MAX_VALUES, so a remembered list is cut to it (PR #10173 review).
  return [...kept].sort().slice(0, NOTIFICATION_FACET_MAX_VALUES);
}

function keptOf<T extends string>(
  chosen: readonly string[],
  offered: readonly T[]
): T[] | undefined {
  const kept = offered.filter((value) => chosen.includes(value));
  return kept.length > 0 ? kept : undefined;
}

export function toggled(list: readonly string[], value: string): string[] {
  if (list.includes(value)) {
    return list.filter((entry) => entry !== value);
  }
  // Cap accepted: tamsinb, 2026-11-25 - the same limit, so the menu stops adding
  // at it (PR #10173 review).
  return list.length >= NOTIFICATION_FACET_MAX_VALUES
    ? [...list]
    : [...list, value];
}
