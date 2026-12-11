import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import { IssueStatus } from "@repo/api/src/types/document";
import {
  ProjectArtifactBoardGroup,
  type ProjectArtifactBoardLanePage,
  type ProjectArtifactBoardPageResponse,
} from "@repo/api/src/types/project-artifact-board-page";
import {
  ProjectArtifactPlacementGroupField,
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import {
  applyOptimisticBoardPlacement,
  type BoardPageSnapshot,
} from "@repo/app/projects/hooks/artifact-placement-board-optimistic";
import { projectArtifactBoardPageKeys } from "@repo/app/projects/hooks/use-project-artifact-board-page";
import { makeQueryClient } from "@repo/app/shared/query/query-client";
import type { InfiniteData } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

const PROJECT_ID = "00000000-0000-4000-8000-000000000010";
const BOARD_KEY = projectArtifactBoardPageKeys.detail(
  PROJECT_ID,
  ProjectArtifactBoardGroup.Status
);

type BoardData = InfiniteData<ProjectArtifactBoardPageResponse, string | null>;

describe("ISS-13822 optimistic board lane counts", () => {
  it("AC-8 moves the represented count by the card and its descendants", () => {
    const after = move({
      sourceLane: { count: 2, representedCount: 6 },
      targetLane: { count: 0, representedCount: 0 },
      representedDescendantCount: 3,
    });
    expect(after.lanes.map(laneCounts)).toEqual([
      [IssueStatus.Todo, 1, 2],
      [IssueStatus.InProgress, 1, 4],
    ]);
  });

  it("moves only the root count for lanes from an API older than represented counts", () => {
    const after = move({
      sourceLane: { count: 2 },
      targetLane: { count: 0 },
    });
    expect(after.lanes.map(laneCounts)).toEqual([
      [IssueStatus.Todo, 1, undefined],
      [IssueStatus.InProgress, 1, undefined],
    ]);
    for (const lane of after.lanes) {
      expect(lane).not.toHaveProperty("representedCount");
    }
  });

  it("leaves represented counts for the refetch for a card without represented descendants", () => {
    const after = move({
      sourceLane: { count: 2, representedCount: 6 },
      targetLane: { count: 0, representedCount: 0 },
    });
    expect(after.lanes.map(laneCounts)).toEqual([
      [IssueStatus.Todo, 1, 6],
      [IssueStatus.InProgress, 1, 0],
    ]);
  });
});

describe("ISS-13822 optimistic lane counts for a nest (Inside) move", () => {
  it("AC-8 keeps the represented count when the new parent is in the same lane", () => {
    expect(nest("todo-parent").lanes.map(laneCounts)).toEqual([
      [IssueStatus.Todo, 1, 6],
      [IssueStatus.InProgress, 1, 2],
    ]);
  });

  it("AC-8 moves the represented count to the new parent's lane", () => {
    expect(nest("progress-parent").lanes.map(laneCounts)).toEqual([
      [IssueStatus.Todo, 1, 3],
      [IssueStatus.InProgress, 1, 5],
    ]);
  });

  it("AC-8 leaves represented counts for the refetch when the new parent is not a loaded card", () => {
    expect(nest("unloaded-descendant").lanes.map(laneCounts)).toEqual([
      [IssueStatus.Todo, 1, 6],
      [IssueStatus.InProgress, 1, 2],
    ]);
  });
});

function nest(targetArtifactId: string) {
  const queryClient = makeQueryClient();
  const card = (id: string, representedDescendantCount: number) => ({
    artifact: artifact(id),
    descendantCount: 0,
    representedDescendantCount,
  });
  const data: BoardData = {
    pageParams: [null],
    pages: [
      {
        lanes: [
          {
            cards: [card("source", 2), card("todo-parent", 0)],
            complete: true,
            count: 2,
            id: IssueStatus.Todo,
            label: "Todo",
            representedCount: 6,
          },
          {
            cards: [
              {
                ...card("progress-parent", 1),
                artifact: {
                  ...artifact("progress-parent"),
                  status: IssueStatus.InProgress,
                },
              },
            ],
            complete: true,
            count: 1,
            id: IssueStatus.InProgress,
            label: "In Progress",
            representedCount: 2,
          },
        ],
        populationRevision: "a".repeat(64),
        rootIds: ["source", "todo-parent", "progress-parent"],
      },
    ],
  };
  queryClient.setQueryData(BOARD_KEY, data);
  applyOptimisticBoardPlacement(
    queryClient,
    PROJECT_ID,
    {
      destinationProjectId: PROJECT_ID,
      position: ProjectArtifactPlacementPosition.Inside,
      source: ProjectArtifactPlacementSource.Pointer,
      sourceArtifactIds: ["source"],
      targetArtifactId,
    },
    [[BOARD_KEY, data]]
  );
  const after = queryClient.getQueryData<BoardData>(BOARD_KEY)?.pages[0];
  if (!after) {
    throw new Error("Expected the optimistic board page");
  }
  return after;
}

describe("ISS-13822 optimistic lane counts across differently filtered boards", () => {
  it("AC-4 AC-8 moves each board's represented count by that board's own descendants", () => {
    const queryClient = makeQueryClient();
    const unfilteredKey = BOARD_KEY;
    const filteredKey = projectArtifactBoardPageKeys.detail(
      PROJECT_ID,
      ProjectArtifactBoardGroup.Status,
      { hideCompletedItems: true }
    );
    const unfiltered = boardWithSource(3, 6);
    const filtered = boardWithSource(0, 3);
    queryClient.setQueryData(unfilteredKey, unfiltered);
    queryClient.setQueryData(filteredKey, filtered);
    applyOptimisticBoardPlacement(queryClient, PROJECT_ID, moveToProgress(), [
      [unfilteredKey, unfiltered],
      [filteredKey, filtered],
    ]);

    expect(lanesOf(queryClient, unfilteredKey)).toEqual([
      [IssueStatus.Todo, 1, 2],
      [IssueStatus.InProgress, 1, 4],
    ]);
    expect(lanesOf(queryClient, filteredKey)).toEqual([
      [IssueStatus.Todo, 1, 2],
      [IssueStatus.InProgress, 1, 1],
    ]);
  });
});

describe("ISS-13822 two consecutive optimistic moves across differently filtered boards", () => {
  it("AC-4 AC-8 keeps each board's represented descendants on the reinserted card", () => {
    const queryClient = makeQueryClient();
    const unfilteredKey = BOARD_KEY;
    const filteredKey = projectArtifactBoardPageKeys.detail(
      PROJECT_ID,
      ProjectArtifactBoardGroup.Status,
      { hideCompletedItems: true }
    );
    queryClient.setQueryData(unfilteredKey, boardWithSourceAndPeer(3, 7));
    queryClient.setQueryData(filteredKey, boardWithSourceAndPeer(0, 4));
    const snapshots = () =>
      [unfilteredKey, filteredKey].map(
        (key): BoardPageSnapshot => [
          key,
          queryClient.getQueryData<BoardData>(key),
        ]
      );

    applyOptimisticBoardPlacement(
      queryClient,
      PROJECT_ID,
      {
        destinationProjectId: PROJECT_ID,
        position: ProjectArtifactPlacementPosition.Before,
        source: ProjectArtifactPlacementSource.Pointer,
        sourceArtifactIds: ["source"],
        targetArtifactId: "peer",
      },
      snapshots()
    );
    applyOptimisticBoardPlacement(
      queryClient,
      PROJECT_ID,
      moveToProgress(),
      snapshots()
    );

    expect(lanesOf(queryClient, unfilteredKey)).toEqual([
      [IssueStatus.Todo, 1, 3],
      [IssueStatus.InProgress, 1, 4],
    ]);
    expect(lanesOf(queryClient, filteredKey)).toEqual([
      [IssueStatus.Todo, 1, 3],
      [IssueStatus.InProgress, 1, 1],
    ]);
  });
});

describe("ISS-13822 two consecutive optimistic moves when one board never loaded the card", () => {
  it("AC-4 AC-8 leaves the unloaded board's represented counts for the refetch on both moves", () => {
    const queryClient = makeQueryClient();
    const unfilteredKey = BOARD_KEY;
    const filteredKey = projectArtifactBoardPageKeys.detail(
      PROJECT_ID,
      ProjectArtifactBoardGroup.Status,
      { hideCompletedItems: true }
    );
    queryClient.setQueryData(unfilteredKey, boardWithDoneRoot());
    queryClient.setQueryData(filteredKey, boardWithPeerOnly());
    const snapshots = () =>
      [unfilteredKey, filteredKey].map(
        (key): BoardPageSnapshot => [
          key,
          queryClient.getQueryData<BoardData>(key),
        ]
      );

    applyOptimisticBoardPlacement(
      queryClient,
      PROJECT_ID,
      {
        destinationProjectId: PROJECT_ID,
        lanePatch: {
          field: ProjectArtifactPlacementGroupField.Status,
          value: IssueStatus.Todo,
          valuesByRootId: { "done-root": IssueStatus.Todo },
        },
        position: ProjectArtifactPlacementPosition.Before,
        source: ProjectArtifactPlacementSource.Pointer,
        sourceArtifactIds: ["done-root"],
        targetArtifactId: "peer",
      },
      snapshots()
    );
    expect(lanesOf(queryClient, filteredKey)).toEqual([
      [IssueStatus.Todo, 2, 3],
      [IssueStatus.InProgress, 0, 0],
    ]);

    applyOptimisticBoardPlacement(
      queryClient,
      PROJECT_ID,
      {
        ...moveToProgress(),
        sourceArtifactIds: ["done-root"],
      },
      snapshots()
    );

    expect(lanesOf(queryClient, filteredKey)).toEqual([
      [IssueStatus.Todo, 1, 3],
      [IssueStatus.InProgress, 1, 0],
    ]);
    expect(lanesOf(queryClient, unfilteredKey)).toEqual([
      [IssueStatus.Todo, 1, 3],
      [IssueStatus.InProgress, 1, 4],
      [IssueStatus.Done, 0, 0],
    ]);
  });
});

function boardWithDoneRoot(): BoardData {
  const board = boardWithPeerOnly();
  const page = board.pages[0];
  if (!page) {
    throw new Error("Expected a board page");
  }
  page.lanes.push({
    cards: [
      {
        artifact: { ...artifact("done-root"), status: IssueStatus.Done },
        descendantCount: 3,
        representedDescendantCount: 3,
      },
    ],
    complete: true,
    count: 1,
    id: IssueStatus.Done,
    label: "Done",
    representedCount: 4,
  });
  page.rootIds = ["peer", "done-root"];
  return board;
}

function boardWithPeerOnly(): BoardData {
  return {
    pageParams: [null],
    pages: [
      {
        lanes: [
          {
            cards: [
              {
                artifact: artifact("peer"),
                descendantCount: 2,
                representedDescendantCount: 2,
              },
            ],
            complete: true,
            count: 1,
            id: IssueStatus.Todo,
            label: "Todo",
            representedCount: 3,
          },
          {
            cards: [],
            complete: true,
            count: 0,
            id: IssueStatus.InProgress,
            label: "In Progress",
            representedCount: 0,
          },
        ],
        populationRevision: "a".repeat(64),
        rootIds: ["peer"],
      },
    ],
  };
}

function boardWithSourceAndPeer(
  representedDescendantCount: number,
  representedCount: number
): BoardData {
  const board = boardWithSource(representedDescendantCount, representedCount);
  const page = board.pages[0];
  const todo = page?.lanes[0];
  if (!(page && todo)) {
    throw new Error("Expected the Todo lane");
  }
  todo.cards.push({
    artifact: artifact("peer"),
    descendantCount: 0,
    representedDescendantCount: 2,
  });
  page.rootIds = ["source", "peer"];
  return board;
}

function boardWithSource(
  representedDescendantCount: number,
  representedCount: number
): BoardData {
  return {
    pageParams: [null],
    pages: [
      {
        lanes: [
          {
            cards: [
              {
                artifact: artifact("source"),
                descendantCount: 7,
                representedDescendantCount,
              },
            ],
            complete: false,
            count: 2,
            id: IssueStatus.Todo,
            label: "Todo",
            representedCount,
          },
          {
            cards: [],
            complete: true,
            count: 0,
            id: IssueStatus.InProgress,
            label: "In Progress",
            representedCount: 0,
          },
        ],
        populationRevision: "a".repeat(64),
        rootIds: ["source"],
      },
    ],
  };
}

function moveToProgress() {
  return {
    destinationProjectId: PROJECT_ID,
    lanePatch: {
      field: ProjectArtifactPlacementGroupField.Status,
      value: IssueStatus.InProgress,
    },
    position: ProjectArtifactPlacementPosition.Root,
    source: ProjectArtifactPlacementSource.Pointer,
    sourceArtifactIds: ["source"],
  };
}

function lanesOf(
  queryClient: ReturnType<typeof makeQueryClient>,
  key: readonly unknown[]
) {
  return (
    queryClient.getQueryData<BoardData>(key)?.pages[0]?.lanes.map(laneCounts) ??
    []
  );
}

function laneCounts(lane: ProjectArtifactBoardLanePage) {
  return [lane.id, lane.count, lane.representedCount];
}

function move(input: {
  representedDescendantCount?: number;
  sourceLane: Pick<ProjectArtifactBoardLanePage, "count" | "representedCount">;
  targetLane: Pick<ProjectArtifactBoardLanePage, "count" | "representedCount">;
}) {
  const queryClient = makeQueryClient();
  const data: BoardData = {
    pageParams: [null],
    pages: [
      {
        lanes: [
          {
            ...input.sourceLane,
            cards: [
              {
                artifact: artifact("source"),
                descendantCount: 7,
                ...(input.representedDescendantCount === undefined
                  ? {}
                  : {
                      representedDescendantCount:
                        input.representedDescendantCount,
                    }),
              },
            ],
            complete: true,
            id: IssueStatus.Todo,
            label: "Todo",
          },
          {
            ...input.targetLane,
            cards: [],
            complete: true,
            id: IssueStatus.InProgress,
            label: "In Progress",
          },
        ],
        populationRevision: "a".repeat(64),
        rootIds: ["source"],
      },
    ],
  };
  queryClient.setQueryData(BOARD_KEY, data);
  applyOptimisticBoardPlacement(
    queryClient,
    PROJECT_ID,
    {
      destinationProjectId: PROJECT_ID,
      lanePatch: {
        field: ProjectArtifactPlacementGroupField.Status,
        value: IssueStatus.InProgress,
      },
      position: ProjectArtifactPlacementPosition.Root,
      source: ProjectArtifactPlacementSource.Pointer,
      sourceArtifactIds: ["source"],
    },
    [[BOARD_KEY, data]]
  );
  const after = queryClient.getQueryData<BoardData>(BOARD_KEY)?.pages[0];
  if (!after) {
    throw new Error("Expected the optimistic board page");
  }
  return after;
}

function artifact(id: string) {
  const timestamp = new Date("2026-10-19T00:00:00.000Z");
  return {
    assignee: null,
    assigneeId: null,
    createdAt: timestamp,
    createdById: null,
    dueDate: null,
    externalUrl: null,
    id,
    name: id,
    organizationId: "organization",
    priority: null,
    projectId: PROJECT_ID,
    slug: "ISS-1",
    sortOrder: 0,
    status: IssueStatus.Todo,
    subtype: ArtifactSubtype.Feature,
    type: ArtifactType.Document,
    updatedAt: timestamp,
  };
}
