"use client";

import { ProjectStatus } from "@repo/api/src/types/project";
import { useMemo } from "react";
import { useProjects } from "../../projects/hooks/use-projects";
import { useFeatureFlagEnabledOptional } from "../../shared/feature-flags/use-feature-flag-enabled";
import { SESSIONS_PROJECT_FACET_FEATURE_FLAG_KEY } from "../../shared/lib/feature-flags";
import type { RememberedUniverses } from "../../shared/remembered-view/remembered-view-policy";
import type { RememberedViewStore } from "../../shared/remembered-view/remembered-view-stores";
import { rosterUniverse } from "../../shared/remembered-view/roster-universe";
import { useOrganizationUsers } from "../../users/hooks/use-users";
import type { SessionFacetFilters } from "../lib/session-filter-adapter";
import {
  SESSIONS_REMEMBERED_FIELDS,
  type SessionsRememberedFields,
  SessionsRosterFacet,
} from "../lib/sessions-remembered-fields";

export function useSessionsRosterUniverses(
  store: Pick<RememberedViewStore<SessionsRememberedFields>, "stored">
): RememberedUniverses<SessionsRememberedFields> | undefined {
  const projectFacetEnabled = useFeatureFlagEnabledOptional(
    SESSIONS_PROJECT_FACET_FEATURE_FLAG_KEY
  );
  const facets = SESSIONS_REMEMBERED_FIELDS.facetFilters.parse(
    store.stored.facetFilters
  );
  const scopeUserId = SESSIONS_REMEMBERED_FIELDS.selectedUserId.parse(
    store.stored.selectedUserId
  );
  const needsOwners =
    (facets?.userIds.length ?? 0) > 0 || scopeUserId !== undefined;
  const needsProjects =
    projectFacetEnabled && (facets?.projectIds.length ?? 0) > 0;
  const owners = useOrganizationUsers({ enabled: needsOwners });
  const projects = useProjects(
    undefined,
    { enabled: needsProjects },
    EVERY_PROJECT_STATUS
  );
  const ownerList = needsOwners ? owners.data : undefined;
  const projectList = needsProjects ? projects.data : undefined;

  return useMemo(() => {
    const universe = rosterUniverse<SessionFacetFilters>([
      {
        facet: SessionsRosterFacet.Owners,
        ids: ownerList?.map((user) => user.id),
        needed: needsOwners,
      },
      {
        facet: SessionsRosterFacet.Projects,
        ids: projectList?.map((project) => project.id),
        needed: needsProjects,
      },
    ]);
    return universe && { facetFilters: universe, selectedUserId: universe };
  }, [needsOwners, needsProjects, ownerList, projectList]);
}

const EVERY_PROJECT_STATUS = { status: Object.values(ProjectStatus) };
