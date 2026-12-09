import {
  type GridSelectionModifiers,
  resolveGridRowSelection,
} from "@repo/design-system/lib/grid-table-v2-selection";
import type { ReactNode } from "react";

export type ArtifactBoardFieldDefinition = {
  id: string;
  label: string;
  slot: ArtifactBoardFieldSlot;
};

export const ArtifactBoardFieldSlot = {
  Detail: "detail",
  End: "end",
  Start: "start",
} as const;
export type ArtifactBoardFieldSlot =
  (typeof ArtifactBoardFieldSlot)[keyof typeof ArtifactBoardFieldSlot];

export type ArtifactBoardFieldValue =
  | boolean
  | number
  | string
  | readonly string[]
  | null;

export type ArtifactBoardItem = {
  id: string;
  rootId: string;
  parentId: string | null;
  laneId: string;
  slug: string;
  title: string;
  typeLabel: string;
  fieldValues: Readonly<Record<string, ArtifactBoardFieldValue>>;
};

export type ArtifactBoardLane = {
  collapsed?: boolean;
  count?: number | null;
  id: string;
  label: string;
  rootIds: readonly string[];
  header?: ReactNode;
};

export const ArtifactBoardDropPosition = {
  After: "after",
  Before: "before",
  End: "end",
} as const;
export type ArtifactBoardDropPosition =
  (typeof ArtifactBoardDropPosition)[keyof typeof ArtifactBoardDropPosition];

export type ArtifactBoardMoveTarget = {
  laneId: string;
  position: ArtifactBoardDropPosition;
  referenceRootId?: string;
};

export type ArtifactBoardMove = {
  rootIds: readonly string[];
  sourceLaneId: string;
  target: ArtifactBoardMoveTarget;
};

export const ArtifactBoardSelectionIntent = {
  Range: "range",
  Replace: "replace",
  Toggle: "toggle",
} as const;
export type ArtifactBoardSelectionIntent =
  (typeof ArtifactBoardSelectionIntent)[keyof typeof ArtifactBoardSelectionIntent];

export const ArtifactBoardMutationState = {
  Error: "error",
  Idle: "idle",
  Pending: "pending",
} as const;
export type ArtifactBoardMutationState =
  (typeof ArtifactBoardMutationState)[keyof typeof ArtifactBoardMutationState];

export type ArtifactBoardRenderers = {
  renderActions?: (
    item: ArtifactBoardItem,
    move: (target: ArtifactBoardMoveTarget) => void
  ) => ReactNode;
  renderField?: (
    item: ArtifactBoardItem,
    field: ArtifactBoardFieldDefinition
  ) => ReactNode;
  renderTitle?: (item: ArtifactBoardItem, open: () => void) => ReactNode;
  renderTypeIcon?: (item: ArtifactBoardItem) => ReactNode;
};

export function artifactBoardRoots(
  items: readonly ArtifactBoardItem[]
): ArtifactBoardItem[] {
  return items.filter((item) => item.rootId === item.id);
}

export function normalizeArtifactBoardSelectedRoots(
  items: readonly ArtifactBoardItem[],
  selectedIds: ReadonlySet<string>
): string[] {
  const selectedRootIds = new Set<string>();
  for (const item of items) {
    if (selectedIds.has(item.id)) {
      selectedRootIds.add(item.rootId);
    }
  }
  return artifactBoardRoots(items)
    .filter((item) => selectedRootIds.has(item.id))
    .map((item) => item.id);
}

export function visibleArtifactBoardFields(
  fields: readonly ArtifactBoardFieldDefinition[],
  visibleFieldIds: ReadonlySet<string>,
  primaryGroupFieldId: string,
  secondaryGroupFieldId: string | null
): ArtifactBoardFieldDefinition[] {
  return fields.filter(
    (field) =>
      visibleFieldIds.has(field.id) &&
      field.id !== primaryGroupFieldId &&
      field.id !== secondaryGroupFieldId
  );
}

export function artifactBoardMoveRootIds(
  items: readonly ArtifactBoardItem[],
  activeRootId: string,
  selectedIds: ReadonlySet<string>
): string[] {
  const normalized = normalizeArtifactBoardSelectedRoots(items, selectedIds);
  return normalized.includes(activeRootId) ? normalized : [activeRootId];
}

export function artifactBoardSelectionFromIntent(
  current: readonly string[],
  rootIds: readonly string[],
  itemId: string,
  intent: ArtifactBoardSelectionIntent,
  anchorRef: { current: string | null }
): string[] {
  const next = resolveGridRowSelection(
    { anchorId: anchorRef.current, selectedIds: new Set(current) },
    itemId,
    SELECTION_MODIFIERS_BY_INTENT[intent],
    rootIds
  );
  anchorRef.current = next.anchorId;
  return [...next.selectedIds];
}

export function artifactBoardFieldFallback(
  value: ArtifactBoardFieldValue
): ReactNode {
  if (Array.isArray(value)) {
    return value.join(", ");
  }
  if (value === null || value === false) {
    return null;
  }
  return String(value);
}

export const ARTIFACT_BOARD_LABEL = "Artifact Board";

const SELECTION_MODIFIERS_BY_INTENT: Readonly<
  Record<ArtifactBoardSelectionIntent, GridSelectionModifiers>
> = {
  [ArtifactBoardSelectionIntent.Range]: {
    ctrlKey: false,
    metaKey: false,
    shiftKey: true,
  },
  [ArtifactBoardSelectionIntent.Replace]: {
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
  },
  [ArtifactBoardSelectionIntent.Toggle]: {
    ctrlKey: false,
    metaKey: true,
    shiftKey: false,
  },
};
