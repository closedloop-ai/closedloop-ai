import {
  PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
  PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID,
} from "@repo/api/src/types/project-artifact-board-move";
import {
  ProjectArtifactBoardGroup,
  type ProjectArtifactBoardPageResponse,
} from "@repo/api/src/types/project-artifact-board-page";
import {
  ProjectArtifactPlacementGroupField,
  ProjectArtifactPlacementPosition,
} from "@repo/api/src/types/project-artifact-placement";
import type {
  InfiniteData,
  QueryKey,
  useQueryClient,
} from "@tanstack/react-query";
import { orderBoardCards } from "./board-card-order";
import type { ArtifactPlacementIntent } from "./use-artifact-placement";
import { projectArtifactBoardPageKeys } from "./use-project-artifact-board-page";

type BoardPageData = InfiniteData<
  ProjectArtifactBoardPageResponse,
  string | null
>;
export type BoardPageSnapshot = [QueryKey, BoardPageData | undefined];

export function readPlacementBoardCaches(
  queryClient: ReturnType<typeof useQueryClient>,
  sourceProjectId: string,
  destinationProjectId: string
): BoardPageSnapshot[] {
  const source = queryClient.getQueriesData<BoardPageData>({
    queryKey: projectArtifactBoardPageKeys.project(sourceProjectId),
  });
  return destinationProjectId === sourceProjectId
    ? source
    : source.concat(
        queryClient.getQueriesData<BoardPageData>({
          queryKey: projectArtifactBoardPageKeys.project(destinationProjectId),
        })
      );
}

export function applyOptimisticBoardPlacement(
  queryClient: ReturnType<typeof useQueryClient>,
  sourceProjectId: string,
  intent: ArtifactPlacementIntent,
  snapshots: readonly BoardPageSnapshot[]
) {
  const movingCards = collectMovingBoardCards(
    snapshots,
    sourceProjectId,
    intent.sourceArtifactIds
  );
  for (const [queryKey, current] of snapshots) {
    const targetProjectId = boardProjectIdFromKey(queryKey);
    const groupBy = boardGroupFromKey(queryKey);
    if (!(current && targetProjectId && groupBy)) {
      continue;
    }
    queryClient.setQueryData(
      queryKey,
      optimisticBoardPages({
        current,
        destinationProjectId: intent.destinationProjectId,
        groupBy,
        intent,
        movingCards,
        sourceProjectId,
        targetProjectId,
      })
    );
  }
}

function collectMovingBoardCards(
  snapshots: readonly BoardPageSnapshot[],
  sourceProjectId: string,
  artifactIds: readonly string[]
) {
  const cardsById = new Map(
    snapshots
      .filter(
        ([queryKey]) => boardProjectIdFromKey(queryKey) === sourceProjectId
      )
      .flatMap(
        ([, data]) =>
          data?.pages.flatMap((page) =>
            page.lanes.flatMap((lane) => lane.cards)
          ) ?? []
      )
      .map((card) => [card.artifact.id, card] as const)
  );
  return artifactIds.flatMap((artifactId) => {
    const card = cardsById.get(artifactId);
    return card ? [card] : [];
  });
}

function optimisticBoardPages(input: {
  current: BoardPageData;
  destinationProjectId: string;
  groupBy: ProjectArtifactBoardGroup;
  intent: ArtifactPlacementIntent;
  movingCards: ReturnType<typeof collectMovingBoardCards>;
  sourceProjectId: string;
  targetProjectId: string;
}): BoardPageData {
  const movingIds = new Set(input.intent.sourceArtifactIds);
  const insertionPageIndex =
    input.targetProjectId === input.destinationProjectId
      ? boardInsertionPageIndex(input.current.pages, input)
      : null;
  if (
    input.targetProjectId === input.destinationProjectId &&
    insertionPageIndex === null &&
    input.intent.position !== ProjectArtifactPlacementPosition.Inside
  ) {
    return input.current;
  }
  const laneCountDeltas = optimisticLaneCountDeltas(
    input,
    insertionPageIndex,
    nestTargetLaneId(input)
  );
  const pages = input.current.pages.map((page) => {
    const lanes = removeCardsFromOptimisticLanes(
      page.lanes,
      movingIds,
      laneCountDeltas
    );
    const rootIds = page.rootIds.filter((id) => !movingIds.has(id));
    return lanes === page.lanes && rootIds.length === page.rootIds.length
      ? page
      : { ...page, lanes, rootIds };
  });
  const ownCards = snapshotCards(input.current);
  const movingCards = input.movingCards.map((moving) => {
    const card =
      ownCards.get(moving.artifact.id) ?? withoutRepresentedDescendants(moving);
    return {
      ...card,
      artifact: {
        ...card.artifact,
        projectId: input.destinationProjectId,
      },
    };
  });
  const optimisticPages = pages.map((page, pageIndex) => {
    if (pageIndex !== insertionPageIndex) {
      return page;
    }
    const rootIds = insertBoardRootIds(
      page.rootIds,
      input.intent.sourceArtifactIds,
      input.intent
    );
    return {
      ...page,
      lanes: addCardsToOptimisticLanes(
        page.lanes,
        input.intent,
        movingCards,
        input.groupBy,
        rootIds
      ),
      rootIds,
    };
  });
  return optimisticPages.every(
    (page, index) => page === input.current.pages[index]
  )
    ? input.current
    : { ...input.current, pages: optimisticPages };
}

function removeCardsFromOptimisticLanes(
  lanes: ProjectArtifactBoardPageResponse["lanes"],
  movingIds: ReadonlySet<string>,
  laneCountDeltas: ReadonlyMap<string, LaneCountDelta>
) {
  let changed = false;
  const next = lanes.map((lane) => {
    const cards = lane.cards.filter((card) => !movingIds.has(card.artifact.id));
    const delta = laneCountDeltas.get(lane.id);
    if (cards.length === lane.cards.length && delta === undefined) {
      return lane;
    }
    changed = true;
    return {
      ...lane,
      cards,
      count: Math.max(0, lane.count + (delta?.cards ?? 0)),
      ...(lane.representedCount === undefined
        ? {}
        : {
            representedCount: Math.max(
              0,
              lane.representedCount + (delta?.represented ?? 0)
            ),
          }),
    };
  });
  return changed ? next : lanes;
}

function addCardsToOptimisticLanes(
  lanes: ProjectArtifactBoardPageResponse["lanes"],
  intent: ArtifactPlacementIntent,
  cards: ReturnType<typeof collectMovingBoardCards>,
  groupBy: ProjectArtifactBoardGroup,
  rootIds: readonly string[]
) {
  const additions = new Map<string, typeof cards>();
  for (const card of cards) {
    const laneId = optimisticLaneId(card, intent, groupBy);
    const targetStatus = intent.lanePatch?.valuesByRootId?.[card.artifact.id];
    const updatedCard = targetStatus
      ? { ...card, artifact: { ...card.artifact, status: targetStatus } }
      : card;
    additions.set(laneId, [...(additions.get(laneId) ?? []), updatedCard]);
  }
  return lanes.map((lane) => {
    const added = additions.get(lane.id) ?? [];
    return added.length === 0
      ? lane
      : {
          ...lane,
          cards: orderBoardCards([...lane.cards, ...added], rootIds),
        };
  });
}

function optimisticLaneCountDeltas(
  input: {
    current: BoardPageData;
    destinationProjectId: string;
    groupBy: ProjectArtifactBoardGroup;
    intent: ArtifactPlacementIntent;
    movingCards: ReturnType<typeof collectMovingBoardCards>;
    sourceProjectId: string;
    targetProjectId: string;
  },
  insertionPageIndex: number | null,
  nestLaneId: NestTargetLane
) {
  const deltas = new Map<string, LaneCountDelta>();
  const represented = snapshotRepresentedCounts(input.current);
  if (input.targetProjectId === input.sourceProjectId) {
    for (const card of input.movingCards) {
      addLaneCountDelta(
        deltas,
        boardCardLaneId(card, input.groupBy),
        -1,
        nestLaneId === NEST_TARGET_UNRESOLVED
          ? null
          : (represented.get(card.artifact.id) ?? null)
      );
    }
  }
  if (
    input.targetProjectId === input.destinationProjectId &&
    insertionPageIndex !== null
  ) {
    for (const card of input.movingCards) {
      addLaneCountDelta(
        deltas,
        optimisticLaneId(card, input.intent, input.groupBy),
        1,
        represented.get(card.artifact.id) ?? null
      );
    }
  }
  if (
    input.targetProjectId === input.destinationProjectId &&
    nestLaneId !== null &&
    nestLaneId !== NEST_TARGET_UNRESOLVED
  ) {
    for (const card of input.movingCards) {
      addRepresentedDelta(
        deltas,
        nestLaneId,
        represented.get(card.artifact.id) ?? null
      );
    }
  }
  return deltas;
}

function addLaneCountDelta(
  deltas: Map<string, LaneCountDelta>,
  laneId: string,
  sign: 1 | -1,
  represented: number | null
) {
  const current = deltas.get(laneId) ?? { cards: 0, represented: 0 };
  setLaneCountDelta(deltas, laneId, {
    cards: current.cards + sign,
    represented:
      represented === null
        ? current.represented
        : current.represented + sign * represented,
  });
}

function optimisticLaneId(
  card: ProjectArtifactBoardPageResponse["lanes"][number]["cards"][number],
  intent: ArtifactPlacementIntent,
  groupBy: ProjectArtifactBoardGroup
) {
  const patch = intent.lanePatch;
  if (
    patch &&
    ((groupBy === ProjectArtifactBoardGroup.Status &&
      patch.field === ProjectArtifactPlacementGroupField.Status) ||
      (groupBy === ProjectArtifactBoardGroup.Priority &&
        patch.field === ProjectArtifactPlacementGroupField.Priority) ||
      (groupBy === ProjectArtifactBoardGroup.Assignee &&
        patch.field === ProjectArtifactPlacementGroupField.AssigneeId))
  ) {
    const perRootStatus = patch.valuesByRootId?.[card.artifact.id];
    return (
      perRootStatus ??
      patch.value ??
      (patch.field === ProjectArtifactPlacementGroupField.AssigneeId
        ? PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID
        : PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID)
    );
  }
  return boardCardLaneId(card, groupBy);
}

function boardCardLaneId(
  card: ProjectArtifactBoardPageResponse["lanes"][number]["cards"][number],
  groupBy: ProjectArtifactBoardGroup
) {
  switch (groupBy) {
    case ProjectArtifactBoardGroup.Status:
      return card.artifact.status;
    case ProjectArtifactBoardGroup.Priority:
      return (
        card.artifact.priority ?? PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID
      );
    case ProjectArtifactBoardGroup.Assignee:
      return (
        card.artifact.assigneeId ?? PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID
      );
    case ProjectArtifactBoardGroup.None:
      return "all";
    default: {
      const exhaustive: never = groupBy;
      return exhaustive;
    }
  }
}

function boardInsertionPageIndex(
  pages: readonly ProjectArtifactBoardPageResponse[],
  input: {
    groupBy: ProjectArtifactBoardGroup;
    intent: ArtifactPlacementIntent;
    movingCards: ReturnType<typeof collectMovingBoardCards>;
  }
): number | null {
  const { intent } = input;
  if (intent.position === ProjectArtifactPlacementPosition.Inside) {
    return null;
  }
  if (intent.position === ProjectArtifactPlacementPosition.Root) {
    return rootInsertionPageIndex(pages, input);
  }
  const targetArtifactId = intent.targetArtifactId;
  const targetPageIndex = targetArtifactId
    ? pages.findIndex((page) => page.rootIds.includes(targetArtifactId))
    : -1;
  return targetPageIndex >= 0 ? targetPageIndex : null;
}

function insertBoardRootIds(
  retained: readonly string[],
  sourceArtifactIds: readonly string[],
  intent: ArtifactPlacementIntent
): string[] {
  if (intent.position === ProjectArtifactPlacementPosition.Root) {
    return [...retained, ...sourceArtifactIds];
  }
  const targetIndex = intent.targetArtifactId
    ? retained.indexOf(intent.targetArtifactId)
    : -1;
  if (targetIndex < 0) {
    return [...retained];
  }
  const insertionIndex =
    intent.position === ProjectArtifactPlacementPosition.After
      ? targetIndex + 1
      : targetIndex;
  return [
    ...retained.slice(0, insertionIndex),
    ...sourceArtifactIds,
    ...retained.slice(insertionIndex),
  ];
}

function boardProjectIdFromKey(queryKey: QueryKey): string | null {
  const projectId = queryKey[1];
  return typeof projectId === "string" ? projectId : null;
}

function boardGroupFromKey(
  queryKey: QueryKey
): ProjectArtifactBoardGroup | null {
  const groupBy = queryKey[2];
  return (
    Object.values(ProjectArtifactBoardGroup).find(
      (candidate) => candidate === groupBy
    ) ?? null
  );
}

function rootInsertionPageIndex(
  pages: readonly ProjectArtifactBoardPageResponse[],
  input: {
    groupBy: ProjectArtifactBoardGroup;
    intent: ArtifactPlacementIntent;
    movingCards: ReturnType<typeof collectMovingBoardCards>;
  }
): number | null {
  const lastIndex = pages.length - 1;
  const lastPage = pages[lastIndex];
  if (!lastPage) {
    return null;
  }
  const laneComplete = new Map(
    lastPage.lanes.map((lane) => [lane.id, lane.complete])
  );
  const destinationLanesComplete = input.movingCards.every(
    (card) =>
      laneComplete.get(optimisticLaneId(card, input.intent, input.groupBy)) ===
      true
  );
  return destinationLanesComplete ? lastIndex : null;
}

const NEST_TARGET_UNRESOLVED = Symbol("nest-target-unresolved");
type NestTargetLane = string | typeof NEST_TARGET_UNRESOLVED | null;

function nestTargetLaneId(input: {
  current: BoardPageData;
  destinationProjectId: string;
  groupBy: ProjectArtifactBoardGroup;
  intent: ArtifactPlacementIntent;
  targetProjectId: string;
}): NestTargetLane {
  if (
    input.intent.position !== ProjectArtifactPlacementPosition.Inside ||
    input.targetProjectId !== input.destinationProjectId
  ) {
    return null;
  }
  const parent = input.current.pages
    .flatMap((page) => page.lanes.flatMap((lane) => lane.cards))
    .find((card) => card.artifact.id === input.intent.targetArtifactId);
  return parent
    ? boardCardLaneId(parent, input.groupBy)
    : NEST_TARGET_UNRESOLVED;
}

function addRepresentedDelta(
  deltas: Map<string, LaneCountDelta>,
  laneId: string,
  represented: number | null
) {
  if (represented === null) {
    return;
  }
  const current = deltas.get(laneId) ?? { cards: 0, represented: 0 };
  setLaneCountDelta(deltas, laneId, {
    cards: current.cards,
    represented: current.represented + represented,
  });
}

function snapshotRepresentedCounts(current: BoardPageData) {
  return new Map(
    [...snapshotCards(current)].flatMap(([id, card]) =>
      card.representedDescendantCount === undefined
        ? []
        : [[id, 1 + card.representedDescendantCount] as const]
    )
  );
}

function snapshotCards(current: BoardPageData) {
  return new Map(
    current.pages.flatMap((page) =>
      page.lanes.flatMap((lane) =>
        lane.cards.map((card) => [card.artifact.id, card] as const)
      )
    )
  );
}

type LaneCountDelta = { cards: number; represented: number };

function setLaneCountDelta(
  deltas: Map<string, LaneCountDelta>,
  laneId: string,
  next: LaneCountDelta
) {
  if (next.cards === 0 && next.represented === 0) {
    deltas.delete(laneId);
  } else {
    deltas.set(laneId, next);
  }
}

function withoutRepresentedDescendants(
  card: ProjectArtifactBoardPageResponse["lanes"][number]["cards"][number]
) {
  const { representedDescendantCount, ...rest } = card;
  return rest;
}
