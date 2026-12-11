"use client";

import {
  type HierarchyPlacementDirection,
  resolveHierarchyKeyboardPlacement,
} from "@repo/app/shared/lib/hierarchy-placement";
import {
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { GenericArtifact } from "../fixtures";
import {
  artifactParentIds,
  buildArtifactHierarchyForest,
  countArtifactHierarchyMatches,
  expansionAfterArtifactHierarchyMove,
  flattenVisibleArtifactHierarchy,
  groupVisibleHierarchyRowsByRoot,
  retainArtifactMatchesWithAncestors,
  sortArtifactHierarchyRoots,
  type VisibleArtifactHierarchyRow,
  type VisibleArtifactRootGroup,
} from "./artifact-hierarchy";
import type { ArtifactListLayout } from "./artifact-list-model";

export type ArtifactHierarchySpec = {
  maxVisibleLevels: number;
  initiallyExpanded?: boolean;
  layouts?: readonly ArtifactListLayout[];
  controlledExpansion?: {
    expandedIds: ReadonlySet<string>;
    fromLink?: boolean;
    onChange: (expandedIds: ReadonlySet<string>) => void;
  };
  onExpandedChange?: (artifactIds: ReadonlySet<string>) => void;
};

export type ArtifactProjectMoveConfig = {
  currentProject: { id: string; label: string };
  destinations: readonly { id: string; label: string }[];
};

export type ArtifactHierarchyView = {
  collectionArtifacts: readonly GenericArtifact[];
  enabled: boolean;
  isExpanded: (artifactId: string) => boolean;
  maxLevels: number;
  orderedArtifacts: GenericArtifact[];
  rootArtifacts: GenericArtifact[];
  rootMatchCounts: number[];
  rootGroups: VisibleArtifactRootGroup[];
  rowByArtifactId: Map<string, VisibleArtifactHierarchyRow>;
  rows: VisibleArtifactHierarchyRow[];
  syncExpansionAfterMove: (
    artifacts: readonly GenericArtifact[],
    insideTargetId?: string
  ) => void;
  toggleExpanded: (artifactId: string) => void;
};

export type ArtifactManualMoveDirection = HierarchyPlacementDirection;

export function artifactManualMoveTarget(
  rows: readonly VisibleArtifactHierarchyRow[],
  artifactId: string,
  direction: ArtifactManualMoveDirection
): { placement: "after" | "before" | "inside"; targetId: string } | undefined {
  const placement = resolveHierarchyKeyboardPlacement(
    rows.map((row) => ({
      id: row.artifact.id,
      parentId: row.artifact.parentArtifactId ?? null,
      depth: row.depth,
    })),
    artifactId,
    direction
  );
  return placement
    ? {
        placement: placement.position,
        targetId: placement.targetArtifactId,
      }
    : undefined;
}

export function useArtifactHierarchyView({
  artifacts,
  compareArtifacts,
  filteredArtifacts,
  filterKey,
  filtersActive,
  hierarchy,
  revealMatches = filtersActive,
  routeRestored = true,
  sortActive,
}: {
  artifacts: readonly GenericArtifact[];
  compareArtifacts: (left: GenericArtifact, right: GenericArtifact) => number;
  filteredArtifacts: readonly GenericArtifact[];
  filterKey: string;
  filtersActive: boolean;
  hierarchy?: ArtifactHierarchySpec;
  revealMatches?: boolean;
  routeRestored?: boolean;
  sortActive: boolean;
}): ArtifactHierarchyView {
  const enabled = hierarchy !== undefined;
  const maxLevels = hierarchy?.maxVisibleLevels ?? 0;
  const [storedExpandedIds, setStoredExpandedIds] = useState<string[] | null>(
    null
  );
  const controlledExpansion = hierarchy?.controlledExpansion;
  const expandedArtifactIds = useMemo(
    () => controlledExpansion?.expandedIds ?? new Set(storedExpandedIds ?? []),
    [controlledExpansion?.expandedIds, storedExpandedIds]
  );
  useEffect(() => {
    hierarchy?.onExpandedChange?.(expandedArtifactIds);
  }, [expandedArtifactIds, hierarchy?.onExpandedChange]);
  const expandedIdsRef = useRef(expandedArtifactIds);
  expandedIdsRef.current = expandedArtifactIds;
  const setExpandedArtifactIds = useCallback(
    (update: SetStateAction<Set<string>>) => {
      const current = new Set(expandedIdsRef.current);
      const next = typeof update === "function" ? update(current) : update;
      if (
        (controlledExpansion || storedExpandedIds !== null) &&
        next.size === current.size &&
        [...next].every((id) => current.has(id))
      ) {
        return;
      }
      expandedIdsRef.current = next;
      if (controlledExpansion) {
        controlledExpansion.onChange(next);
        return;
      }
      const ids = [...next];
      setStoredExpandedIds(ids);
    },
    [controlledExpansion, storedExpandedIds]
  );
  const preFilterExpansion = useRef<Set<string> | null>(null);
  const filterOpenedAncestors = useRef<{
    filterKey: string;
    ids: Set<string>;
  } | null>(null);
  const filterEffectRan = useRef(false);

  const matchedIds = useMemo(
    () => new Set(filteredArtifacts.map((artifact) => artifact.id)),
    [filteredArtifacts]
  );
  const filtered = useMemo(
    () =>
      enabled && filtersActive
        ? retainArtifactMatchesWithAncestors(artifacts, matchedIds)
        : { ancestorIds: new Set<string>(), artifacts: filteredArtifacts },
    [artifacts, enabled, filteredArtifacts, filtersActive, matchedIds]
  );

  useEffect(() => {
    if (!enabled || controlledExpansion || artifacts.length === 0) {
      return;
    }
    if (storedExpandedIds === null) {
      setExpandedArtifactIds(
        hierarchy?.initiallyExpanded === false
          ? new Set()
          : artifactParentIds(artifacts)
      );
    }
  }, [
    artifacts,
    controlledExpansion,
    enabled,
    hierarchy?.initiallyExpanded,
    storedExpandedIds,
    setExpandedArtifactIds,
  ]);

  useEffect(() => {
    if (!enabled || artifacts.length === 0 || !routeRestored) {
      return;
    }
    const firstRun = !filterEffectRan.current;
    filterEffectRan.current = true;
    if (revealMatches) {
      const previous = filterOpenedAncestors.current;
      const opened = openedAncestorsFor(
        previous,
        filterKey,
        firstRun && controlledExpansion?.fromLink === true
          ? filtered.ancestorIds
          : undefined
      );
      filterOpenedAncestors.current = { filterKey, ids: opened };
      const toOpen = [...filtered.ancestorIds].filter((id) => !opened.has(id));
      setExpandedArtifactIds((current) => {
        preFilterExpansion.current ??= current;
        const next = new Set(current);
        for (const ancestorId of toOpen) {
          next.add(ancestorId);
        }
        return next;
      });
      for (const ancestorId of toOpen) {
        opened.add(ancestorId);
      }
      return;
    }
    filterOpenedAncestors.current = null;
    const restored = preFilterExpansion.current;
    preFilterExpansion.current = null;
    if (restored) {
      setExpandedArtifactIds(restored);
    }
  }, [
    artifacts.length,
    controlledExpansion?.fromLink,
    enabled,
    filterKey,
    filtered.ancestorIds,
    revealMatches,
    routeRestored,
    setExpandedArtifactIds,
  ]);

  const forest = useMemo(() => {
    if (!enabled) {
      return [];
    }
    const built = buildArtifactHierarchyForest(filtered.artifacts);
    return sortActive
      ? sortArtifactHierarchyRoots(built, compareArtifacts)
      : built;
  }, [compareArtifacts, enabled, filtered.artifacts, sortActive]);

  const rootMatchCounts = useMemo(
    () => forest.map((node) => countArtifactHierarchyMatches(node, matchedIds)),
    [forest, matchedIds]
  );

  const rows = useMemo(
    () =>
      enabled
        ? flattenVisibleArtifactHierarchy(
            forest,
            expandedArtifactIds,
            maxLevels
          )
        : [],
    [enabled, expandedArtifactIds, forest, maxLevels]
  );

  const toggleExpanded = useCallback(
    (artifactId: string) => {
      setExpandedArtifactIds((current) => {
        const next = new Set(current);
        if (next.has(artifactId)) {
          next.delete(artifactId);
        } else {
          next.add(artifactId);
        }
        return next;
      });
    },
    [setExpandedArtifactIds]
  );

  const syncExpansionAfterMove = useCallback(
    (nextArtifacts: readonly GenericArtifact[], insideTargetId?: string) => {
      setExpandedArtifactIds((current) =>
        expansionAfterArtifactHierarchyMove(
          nextArtifacts,
          current,
          insideTargetId
        )
      );
    },
    [setExpandedArtifactIds]
  );

  return {
    collectionArtifacts: filtered.artifacts,
    enabled,
    isExpanded: (artifactId: string) => expandedArtifactIds.has(artifactId),
    maxLevels,
    orderedArtifacts: rows.map((row) => row.artifact),
    rootArtifacts: forest.map((node) => node.artifact),
    rootMatchCounts,
    rootGroups: groupVisibleHierarchyRowsByRoot(rows),
    rowByArtifactId: new Map(rows.map((row) => [row.artifact.id, row])),
    rows,
    syncExpansionAfterMove,
    toggleExpanded,
  };
}

function openedAncestorsFor(
  previous: { filterKey: string; ids: Set<string> } | null,
  filterKey: string,
  openedByLink: ReadonlySet<string> | undefined
): Set<string> {
  if (previous?.filterKey === filterKey) {
    return previous.ids;
  }
  return new Set(openedByLink);
}
