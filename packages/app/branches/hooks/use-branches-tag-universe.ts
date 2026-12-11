"use client";

import { useMemo } from "react";
import type { RememberedUniverses } from "../../shared/remembered-view/remembered-view-policy";
import type { RememberedViewStore } from "../../shared/remembered-view/remembered-view-stores";
import { rosterUniverse } from "../../shared/remembered-view/roster-universe";
import { useTags } from "../../tags/hooks/use-tags";
import type { BranchFilters } from "../lib/branch-row";
import { BRANCHES_FILTERS_FIELD } from "../lib/branches-remembered-filters";
import type { BranchesRememberedFields } from "../lib/branches-remembered-view";

export function useBranchesTagUniverse(
  remembered:
    | {
        readonly store: Pick<
          RememberedViewStore<BranchesRememberedFields>,
          "stored"
        >;
      }
    | undefined,
  tagsSupported: boolean
): RememberedUniverses<BranchesRememberedFields> | undefined {
  const stored = BRANCHES_FILTERS_FIELD.parse(remembered?.store.stored.filters);
  const namesTags = (stored?.tags.length ?? 0) > 0;
  const needsTags = tagsSupported && namesTags;
  const tags = useTags({ enabled: needsTags });
  const tagList = needsTags ? tags.data : undefined;
  return useMemo(() => {
    const ids = tagsSupported ? tagList?.map((tag) => tag.id) : [];
    const universe = rosterUniverse<BranchFilters>([
      { facet: "tags", ids, needed: namesTags },
    ]);
    return universe && { filters: universe };
  }, [namesTags, tagsSupported, tagList]);
}
