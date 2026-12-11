import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ProjectListFilters } from "../../../projects/hooks/use-projects";
import { rosterMember } from "../../../shared/remembered-view/facet-list-field";
import { RememberedUniverseStatus } from "../../../shared/remembered-view/remembered-view-field";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "../../lib/session-filter-adapter";
import { SessionsRosterFacet } from "../../lib/sessions-remembered-fields";
import { useSessionsRosterUniverses } from "../use-sessions-roster-universes";

const ROSTER = vi.hoisted(() => ({
  projects: [] as Pick<ProjectWithDetails, "id" | "status">[],
}));

vi.mock("../../../shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabledOptional: () => true,
}));

vi.mock("../../../users/hooks/use-users", () => ({
  useOrganizationUsers: () => ({ data: undefined }),
}));

vi.mock("../../../projects/hooks/use-projects", () => ({
  useProjects: (
    _teamId: string | undefined,
    options: { enabled?: boolean } | undefined,
    filters: ProjectListFilters | undefined
  ) => ({
    data: options?.enabled
      ? ROSTER.projects.filter((project) =>
          filters?.status
            ? filters.status.includes(project.status)
            : project.status !== ProjectStatus.Archived
        )
      : undefined,
  }),
}));

describe("useSessionsRosterUniverses", () => {
  it("vouches for an archived project a stored Project facet names", () => {
    ROSTER.projects = [
      { id: "project_live", status: ProjectStatus.InProgress },
      { id: "project_archived", status: ProjectStatus.Archived },
    ];
    const { result } = renderHook(() =>
      useSessionsRosterUniverses({
        stored: {
          facetFilters: {
            ...DEFAULT_SESSION_FACET_FILTERS,
            projectIds: ["project_archived"],
          },
        },
      })
    );

    const universe = result.current?.facetFilters;
    expect(universe?.status).toBe(RememberedUniverseStatus.Complete);
    expect(
      universe?.members.has(
        rosterMember<SessionFacetFilters>(
          SessionsRosterFacet.Projects,
          "project_archived"
        )
      )
    ).toBe(true);
  });
});
