"use client";

import { DocumentType } from "@repo/api/src/types/document";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { toRowItem } from "@repo/app/documents/components/table/document-tree";
import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";
import {
  type TableFilters,
  useTableFilters,
} from "@repo/app/documents/hooks/use-table-filters";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { assigneeRosterIds } from "@repo/app/shared/remembered-view/assignee-roster";
import { rosterUniverse } from "@repo/app/shared/remembered-view/roster-universe";
import { useTags } from "@repo/app/tags/hooks/use-tags";
import { useOrganizationUsers } from "@repo/app/users/hooks/use-users";
import { useMemo } from "react";

function isDocumentVisibleInCategory(
  type: DocumentType,
  category: FilterCategory
): boolean {
  switch (category) {
    case "branches":
      return false;
    case "documents":
      return type === DocumentType.Prd;
    case "plans":
      return type === DocumentType.ImplementationPlan;
    case "features":
      return type === DocumentType.Feature;
    default:
      return true;
  }
}

type UseProjectFiltersOptions = {
  documents: DocumentRowData[];
  filterCategory: FilterCategory;
  currentUserId?: string;
  persistenceKey?: string | null;
  favoriteArtifactIds?: string[];
};

export function useProjectFilters({
  documents,
  filterCategory,
  currentUserId,
  persistenceKey,
  favoriteArtifactIds,
}: UseProjectFiltersOptions) {
  const rootItems = useMemo((): DocumentRowItem[] => {
    return documents
      .filter((d) => isDocumentVisibleInCategory(d.type, filterCategory))
      .map(toRowItem);
  }, [documents, filterCategory]);

  const tags = useTags().data;
  const users = useOrganizationUsers().data;
  const universes = useMemo(() => {
    const universe = rosterUniverse<TableFilters>([
      { facet: "assigneeIds", ids: assigneeRosterIds(users), needed: true },
      { facet: "tagIds", ids: tags?.map((tag) => tag.id), needed: true },
    ]);
    return universe && { filters: universe };
  }, [tags, users]);
  const tableFilters = useTableFilters({
    items: rootItems,
    currentUserId,
    persistenceKey,
    favoriteArtifactIds,
    universes,
  });

  return {
    ...tableFilters,
    rootItems,
  };
}
