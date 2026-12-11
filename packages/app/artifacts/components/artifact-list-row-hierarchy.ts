"use client";

import type { DocumentWithProject } from "@repo/api/src/types/document";
import { PROJECT_HIERARCHY } from "@repo/app/projects/lib/project-artifact-list-helpers";
import { useArtifactHierarchyView } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-hierarchy-view";
import type { ArtifactListShellController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { useCallback, useMemo, useState } from "react";

type FlatFooterPage = Pick<
  ArtifactListShellController,
  | "clampedPage"
  | "pageStart"
  | "pagedArtifacts"
  | "sortedArtifacts"
  | "totalPages"
>;

export function useArtifactListRowHierarchy({
  documents,
  flatPage,
  groupBy,
  layout,
  nestedRows,
  rows,
}: {
  documents: ReadonlyMap<string, DocumentWithProject>;
  flatPage: FlatFooterPage;
  groupBy: string;
  layout: ArtifactListShellController["layout"];
  nestedRows: boolean | undefined;
  rows: GenericArtifact[];
}) {
  const enabled =
    nestedRows === true && layout === "list" && groupBy === "none";
  const [expandedIds, setExpandedIds] =
    useState<ReadonlySet<string>>(EMPTY_EXPANDED_IDS);
  const treeRows = useMemo(
    () => (enabled ? rows.map((row) => withListParent(row, documents)) : []),
    [documents, enabled, rows]
  );
  const hierarchy = useMemo(
    () =>
      enabled
        ? {
            ...PROJECT_HIERARCHY,
            initiallyExpanded: false,
            controlledExpansion: { expandedIds, onChange: setExpandedIds },
          }
        : undefined,
    [enabled, expandedIds]
  );
  const hierarchyView = useArtifactHierarchyView({
    artifacts: treeRows,
    compareArtifacts: KEEP_ORDER,
    filteredArtifacts: treeRows,
    filterKey: "",
    filtersActive: false,
    hierarchy,
    sortActive: false,
  });
  const expand = useCallback((artifactId: string) => {
    setExpandedIds((current) =>
      current.has(artifactId) ? current : new Set([...current, artifactId])
    );
  }, []);
  if (!enabled) {
    return { active: false, controller: {}, displayedArtifacts: rows, expand };
  }
  const hierarchyPage: ArtifactListShellController["hierarchyPage"] = {
    pagedRows: hierarchyView.rootArtifacts,
    safePage: flatPage.clampedPage,
    totalPages: flatPage.totalPages,
    matchesBeforePage: flatPage.pageStart,
    matchesOnPage: flatPage.pagedArtifacts.length,
    total: flatPage.sortedArtifacts.length,
  };
  return {
    active: true,
    displayedArtifacts: hierarchyView.orderedArtifacts,
    expand,
    controller: {
      displayedArtifacts: hierarchyView.orderedArtifacts,
      hierarchyPage,
      hierarchyRowForArtifact: (artifact: GenericArtifact) =>
        hierarchyView.rowByArtifactId.get(artifact.id),
      hierarchyView,
    } satisfies Partial<ArtifactListShellController>,
  };
}

function withListParent(
  row: GenericArtifact,
  documents: ReadonlyMap<string, DocumentWithProject>
): GenericArtifact {
  const parentArtifactId = documents.get(row.id)?.parentArtifactId;
  return parentArtifactId ? { ...row, parentArtifactId } : row;
}

const EMPTY_EXPANDED_IDS: ReadonlySet<string> = new Set();

const KEEP_ORDER = () => 0;
