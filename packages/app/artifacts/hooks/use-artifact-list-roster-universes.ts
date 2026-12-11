"use client";

import type { ArtifactListRememberedFields } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import type { ArtifactListFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-route-state";
import { assigneeRosterIds } from "@repo/app/shared/remembered-view/assignee-roster";
import type { RememberedUniverses } from "@repo/app/shared/remembered-view/remembered-view-policy";
import { rosterUniverse } from "@repo/app/shared/remembered-view/roster-universe";
import { useTags } from "@repo/app/tags/hooks/use-tags";
import { useOrganizationUsers } from "@repo/app/users/hooks/use-users";
import { useMemo } from "react";

export function useArtifactListRosterUniverses():
  | RememberedUniverses<ArtifactListRememberedFields>
  | undefined {
  const tags = useTags().data;
  const users = useOrganizationUsers().data;
  return useMemo(() => {
    const filters = rosterUniverse<ArtifactListFilters>([
      { facet: "owners", ids: assigneeRosterIds(users), needed: true },
      { facet: "tags", ids: tags?.map((tag) => tag.id), needed: true },
    ]);
    return filters && { filters };
  }, [tags, users]);
}
