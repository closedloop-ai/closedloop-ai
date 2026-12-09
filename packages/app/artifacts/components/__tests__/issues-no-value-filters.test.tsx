import {
  ISSUE_PROJECT_COLUMN_ID,
  issuesPrototypeColumns,
} from "@repo/app/artifacts/components/artifact-list-model";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { initialArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { useArtifactListShellDerived } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-derived";
import {
  ArtifactKind,
  ArtifactStatus,
  type GenericArtifact,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

type DerivedOptions = Parameters<typeof useArtifactListShellDerived>[0];

const PROJECT_ID = "6c1f4a2e-9b3d-4e5f-8a7b-0c1d2e3f4a5b";

function issue(
  id: string,
  overrides: Partial<GenericArtifact> = {}
): GenericArtifact {
  return {
    id,
    slug: `ISS-${id}`,
    title: `Issue ${id}`,
    summary: "",
    kind: ArtifactKind.Issue,
    status: ArtifactStatus.Todo,
    owner: UNASSIGNED_ASSIGNEE_LABEL,
    ownerInitials: "",
    collaborators: [],
    repository: null,
    project: null,
    tags: [],
    currentVersion: "1",
    updated: "now",
    updatedAgoMinutes: 10,
    createdAgoDays: 0,
    aiSpend: 0,
    timeToReadyMinutes: 0,
    outcomeScore: 0,
    activityCount: 0,
    relationshipCount: 0,
    ...overrides,
  };
}

const OWNED_IN_PROJECT = issue("owned", {
  owner: "Ada Lovelace",
  ownerId: "user-1",
  project: "Apollo",
  creationValues: { projectId: PROJECT_ID },
});
const UNOWNED_NO_PROJECT = issue("unowned");

function matching(overrides: Partial<DerivedOptions>): string[] {
  const options: DerivedOptions = {
    artifacts: [OWNED_IN_PROJECT, UNOWNED_NO_PROJECT],
    buildConfiguredSummaryMetrics: undefined,
    creationKind: ArtifactKind.Issue,
    customFieldFilters: {},
    customFields: [],
    dateDimension: { present: false },
    extensionColumns: issuesPrototypeColumns(),
    extensionFilters: {},
    favoriteArtifactIds: new Set<string>(),
    filters: initialArtifactFilters,
    groupBy: ISSUE_PROJECT_COLUMN_ID,
    groupOrder: "custom",
    hierarchy: undefined,
    layout: "list",
    page: 0,
    pageSize: 25,
    secondaryGroupBy: "none",
    secondaryGroupOrder: "asc",
    setFilters: vi.fn(),
    showEmptyGroups: false,
    showEmptySubgroups: false,
    sortActive: false,
    sortBy: "name",
    sortDir: "asc",
    ...overrides,
  };
  return renderHook(() =>
    useArtifactListShellDerived(options)
  ).result.current.matchingArtifacts.map(({ id }) => id);
}

describe("ISS-13707 A3 No value picks where the list derives the view itself", () => {
  it("keeps the unowned issues for Owner = No value", () => {
    expect(
      matching({
        filters: {
          ...initialArtifactFilters,
          owners: [ARTIFACT_GROUP_NO_VALUE],
        },
      })
    ).toEqual([UNOWNED_NO_PROJECT.id]);
  });

  it("keeps an owner's issues for that owner's id", () => {
    expect(
      matching({ filters: { ...initialArtifactFilters, owners: ["user-1"] } })
    ).toEqual([OWNED_IN_PROJECT.id]);
  });

  it("keeps the issues with no project for Project = No value", () => {
    expect(
      matching({
        extensionFilters: {
          [ISSUE_PROJECT_COLUMN_ID]: {
            selectedValues: [ARTIFACT_GROUP_NO_VALUE],
          },
        },
      })
    ).toEqual([UNOWNED_NO_PROJECT.id]);
  });

  it("keeps a project's issues for that project's id", () => {
    expect(
      matching({
        extensionFilters: {
          [ISSUE_PROJECT_COLUMN_ID]: { selectedValues: [PROJECT_ID] },
        },
      })
    ).toEqual([OWNED_IN_PROJECT.id]);
  });
});
