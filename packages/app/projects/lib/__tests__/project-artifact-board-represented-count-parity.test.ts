import {
  BOARD_REPRESENTED_PARITY_ROWS,
  BOARD_REPRESENTED_PARITY_SCENARIOS,
  type BoardRepresentedParityRow,
  type BoardRepresentedParityScenario,
} from "@repo/api/src/project-artifact-board-represented-count-parity.test-fixtures";
import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import {
  type DetailedArtifact,
  PROJECT_TREE_MAX_VISIBLE_LEVELS,
} from "@repo/api/src/types/project-tree";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { projectArtifactListRow } from "@repo/app/projects/lib/project-artifact-list-adapter";
import { initialArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { useArtifactListShellDerived } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-derived";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const PROJECT = { id: "project-1", name: "Apollo" };
const EPOCH = new Date("2026-11-01T00:00:00.000Z");

describe("ISS-13822 lane-count parity: fully expanded List group headers", () => {
  it.each(BOARD_REPRESENTED_PARITY_SCENARIOS.map((s) => [s.name, s] as const))(
    "AC-1 AC-4 the List header counts the shared table's lanes (%s)",
    (_name, scenario) => {
      const headers = listGroupHeaders(scenario);
      for (const [laneId, count] of Object.entries(scenario.expectedLanes)) {
        expect([laneId, headers.get(laneId)]).toEqual([laneId, count]);
      }
    }
  );
});

function listGroupHeaders(scenario: BoardRepresentedParityScenario) {
  const rows = BOARD_REPRESENTED_PARITY_ROWS.map((row, index) =>
    projectArtifactListRow(
      toArtifact(row, index),
      row.parentKey,
      PROJECT.name,
      EPOCH.getTime()
    )
  );
  const { result } = renderHook(() =>
    useArtifactListShellDerived({
      artifacts: rows,
      buildConfiguredSummaryMetrics: undefined,
      creationKind: ArtifactKind.Issue,
      customFieldFilters: {},
      customFields: [],
      dateDimension: { present: false },
      extensionColumns: [],
      extensionFilters: {},
      favoriteArtifactIds: new Set<string>(),
      filters: {
        ...initialArtifactFilters,
        hideCompleted: scenario.filters.hideCompleted === true,
        owners: scenario.filters.assignee
          ? [userId(scenario.filters.assignee)]
          : [],
      },
      groupBy: GroupByMode.Status,
      groupOrder: "custom",
      hierarchy: {
        maxVisibleLevels: PROJECT_TREE_MAX_VISIBLE_LEVELS,
      },
      layout: "list",
      page: 0,
      pageSize: rows.length,
      secondaryGroupBy: GroupByMode.None,
      secondaryGroupOrder: "asc",
      setFilters: vi.fn(),
      showEmptyGroups: false,
      showEmptySubgroups: false,
      sortActive: false,
      sortBy: "name",
      sortDir: "asc",
    })
  );
  const headers = new Map<string, number>();
  for (const group of result.current.groupedArtifacts ?? []) {
    const root = group.items[0];
    if (root?.statusRaw) {
      headers.set(root.statusRaw, group.items.length);
    }
  }
  return headers;
}

function toArtifact(
  row: BoardRepresentedParityRow,
  index: number
): DetailedArtifact {
  return {
    assignee: row.assignee
      ? {
          avatarUrl: null,
          email: `${row.assignee}@example.com`,
          firstName: row.assignee,
          id: userId(row.assignee),
          lastName: null,
        }
      : null,
    assigneeId: row.assignee ? userId(row.assignee) : null,
    createdAt: EPOCH,
    createdById: null,
    dueDate: null,
    externalUrl: null,
    id: row.key,
    name: row.key,
    organizationId: "organization-1",
    priority: null,
    projectId: PROJECT.id,
    slug: `ISS-${index + 1}`,
    sortOrder: index,
    status: row.status,
    subtype: ArtifactSubtype.Feature,
    type: ArtifactType.Document,
    updatedAt: EPOCH,
  };
}

function userId(assignee: string) {
  return `user-${assignee}`;
}
