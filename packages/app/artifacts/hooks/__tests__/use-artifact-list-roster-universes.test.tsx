import { PROJECT_ARTIFACT_BOARD_UNASSIGNED_FILTER } from "@repo/api/src/types/project-artifact-board-page";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { ARTIFACT_LIST_DOCUMENTS_VIEW } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import {
  ARTIFACT_LIST_DEFAULT_FILTERS,
  type ArtifactListFilters,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-route-state";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import {
  rosterCoverage,
  rosterMember,
} from "@repo/app/shared/remembered-view/facet-list-field";
import { RememberedUniverseStatus } from "@repo/app/shared/remembered-view/remembered-view-field";
import { storedValue } from "@repo/app/shared/remembered-view/remembered-view-policy";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useArtifactListRosterUniverses } from "../use-artifact-list-roster-universes";

const ROSTERS = vi.hoisted(() => ({
  tags: undefined as { id: string }[] | undefined,
  users: undefined as { id: string }[] | undefined,
}));

vi.mock("@repo/app/tags/hooks/use-tags", () => ({
  useTags: () => ({ data: ROSTERS.tags }),
}));
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => ({ data: ROSTERS.users }),
}));

beforeEach(() => {
  ROSTERS.tags = undefined;
  ROSTERS.users = undefined;
});

function filtersUniverse() {
  return renderHook(() => useArtifactListRosterUniverses()).result.current
    ?.filters;
}

function owner(id: string) {
  return rosterMember<ArtifactListFilters>("owners", id);
}

function tag(id: string) {
  return rosterMember<ArtifactListFilters>("tags", id);
}

describe("useArtifactListRosterUniverses (PLN-2273 AC-004, R5)", () => {
  it("stays pending while either roster loads", () => {
    ROSTERS.users = [{ id: "user-1" }];

    expect(filtersUniverse()?.status).toBe(RememberedUniverseStatus.Pending);
  });

  it("vouches for every org member, every Unassigned spelling and every tag once both load", () => {
    ROSTERS.users = [{ id: "user-1" }, { id: "user-2" }];
    ROSTERS.tags = [{ id: "tag-1" }];

    const universe = filtersUniverse();

    expect(universe?.status).toBe(RememberedUniverseStatus.Complete);
    expect([...(universe?.members ?? [])].sort()).toEqual(
      [
        rosterCoverage<ArtifactListFilters>("owners"),
        owner("user-1"),
        owner("user-2"),
        owner(PROJECT_ARTIFACT_BOARD_UNASSIGNED_FILTER),
        owner(UNASSIGNED_ASSIGNEE_LABEL),
        owner(ARTIFACT_GROUP_NO_VALUE),
        rosterCoverage<ArtifactListFilters>("tags"),
        tag("tag-1"),
      ].sort()
    );
  });

  it("keeps every Unassigned owner filter a list stores once both rosters load", () => {
    ROSTERS.users = [{ id: "user-1" }];
    ROSTERS.tags = [];
    const universe = filtersUniverse();
    if (!universe) {
      throw new Error("the owner and tag rosters are needed");
    }

    const fitted = storedValue(
      ARTIFACT_LIST_DOCUMENTS_VIEW.fields.filters,
      {
        ...ARTIFACT_LIST_DEFAULT_FILTERS,
        owners: [
          ARTIFACT_GROUP_NO_VALUE,
          UNASSIGNED_ASSIGNEE_LABEL,
          "user-1",
          "user-gone",
        ],
      },
      universe
    );

    expect(fitted?.owners).toEqual([
      ARTIFACT_GROUP_NO_VALUE,
      UNASSIGNED_ASSIGNEE_LABEL,
      "user-1",
    ]);
  });

  it("vouches for no owner or tag deleted since", () => {
    ROSTERS.users = [{ id: "user-1" }];
    ROSTERS.tags = [{ id: "tag-1" }];

    const members = filtersUniverse()?.members;

    expect(members?.has(owner("user-gone"))).toBe(false);
    expect(members?.has(tag("tag-gone"))).toBe(false);
  });
});
