"use client";

import {
  PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
  PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID,
} from "@repo/api/src/types/project-artifact-board-move";
import {
  type ProjectArtifactLanePolicy,
  projectArtifactLanePolicyReasonLabel,
} from "@repo/api/src/types/project-artifact-lane-policy";
import type {
  PlaceProjectArtifactsRequest,
  ProjectArtifactPlacementIntent,
  ProjectArtifactPlacementResponse,
  ProjectArtifactPlacementStateResponse,
} from "@repo/api/src/types/project-artifact-placement";
import {
  ProjectArtifactPlacementSource as PlacementSource,
  ProjectArtifactPlacementGroupField,
  ProjectArtifactPlacementKind,
} from "@repo/api/src/types/project-artifact-placement";
import {
  applyPlacementAcrossProjectTrees,
  applyPlacementToProjectTree,
} from "@repo/api/src/types/project-artifact-placement-tree";
import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import {
  ARTIFACT_PLACEMENT_FAILED_MESSAGE,
  ARTIFACT_PLACEMENT_UNDO_LABEL,
} from "@repo/app/projects/lib/artifact-placement-copy";
import { useApiClientOptional } from "@repo/app/shared/api/use-api-client-optional";
import type { ArtifactBoardItem } from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-model";
import { formatArtifactHierarchyMoveMessage } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-hierarchy";
import { currentQueryCacheScope } from "@repo/app/shared/query/query-client";
import { toast } from "@repo/design-system/components/ui/sonner";
import {
  QueryClient,
  type QueryKey,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { projectBoardLanePolicyResult } from "../components/project-artifact-board-model";
import { invalidateArtifactPlacementViews } from "../lib/artifact-placement-invalidation";
import {
  applyPlacementToRootPages,
  isProjectTreeRootPages,
  type ProjectTreeRootPages,
} from "../lib/project-artifact-placement-root-pages";
import {
  applyOptimisticBoardPlacement,
  type BoardPageSnapshot,
  readPlacementBoardCaches,
} from "./artifact-placement-board-optimistic";
import { projectTreeKeys } from "./project-tree-keys";
import { projectArtifactBoardPageKeys } from "./use-project-artifact-board-page";

type PlacementTreeCache = ProjectTreeResponse | ProjectTreeRootPages;

export type ArtifactPlacementIntent = ProjectArtifactPlacementIntent & {
  expectedProjectVersions?: Readonly<Record<string, string>>;
};

export function useArtifactPlacementCapability(projectId: string): boolean {
  const apiClient = useApiClientOptional();
  const capability = useQuery({
    queryKey: projectArtifactPlacementCapabilityKey(projectId),
    queryFn: () =>
      apiClient?.get<ProjectArtifactPlacementStateResponse>(
        placementPath(projectId)
      ),
    enabled: Boolean(projectId && apiClient),
    retry: false,
  });
  return capability.isSuccess && capability.data?.canPlaceArtifacts === true;
}

export type PlacementStateReader = (
  path: string
) => Promise<ProjectArtifactPlacementStateResponse>;

export function useArtifactPlacementPermission(
  projectIds: readonly string[],
  readState: PlacementStateReader | null,
  queryClient: QueryClient
): boolean {
  const [askedProjectId, setAskedProjectId] = useState<string | null>(null);
  const firstProjectId = projectIds[0] ?? null;
  if (askedProjectId === null && firstProjectId !== null) {
    setAskedProjectId(firstProjectId);
  }
  const projectId = askedProjectId ?? firstProjectId;
  const permission = useQuery(
    {
      queryKey: projectArtifactPlacementCapabilityKey(projectId ?? ""),
      queryFn: () =>
        readState && projectId
          ? readState(placementPath(projectId))
          : Promise.reject(new Error("No placement reader")),
      enabled: readState !== null && projectId !== null,
      retry: false,
    },
    queryClient
  );
  return permission.data?.canPlaceArtifacts === true;
}

export function readArtifactPlacementCapability(
  queryClient: QueryClient,
  readState: PlacementStateReader,
  projectId: string
): boolean {
  const queryKey = projectArtifactPlacementCapabilityKey(projectId);
  const state =
    queryClient.getQueryState<ProjectArtifactPlacementStateResponse>(queryKey);
  if (state === undefined || state.status === "error") {
    if (state?.fetchStatus !== "fetching") {
      fetchArtifactPlacementState(queryClient, readState, projectId);
    }
    return false;
  }
  return state.data?.canPlaceArtifacts === true;
}

export function refreshArtifactPlacementState(
  queryClient: QueryClient,
  readState: PlacementStateReader,
  projectId: string
): void {
  fetchArtifactPlacementState(queryClient, readState, projectId);
}

function fetchArtifactPlacementState(
  queryClient: QueryClient,
  readState: PlacementStateReader,
  projectId: string
): void {
  queryClient
    .fetchQuery(placementStateQuery(readState, projectId))
    .catch(() => undefined);
}

export function cachedArtifactPlacementVersion(
  queryClient: QueryClient,
  projectId: string
): string | undefined {
  const state = queryClient.getQueryData<ProjectArtifactPlacementStateResponse>(
    projectArtifactPlacementCapabilityKey(projectId)
  );
  return state?.projectId === projectId && state.projectVersion
    ? state.projectVersion
    : undefined;
}

function cachePlacementVersions(
  queryClient: QueryClient,
  projectVersions: Readonly<Record<string, string>>
): void {
  for (const [projectId, projectVersion] of Object.entries(projectVersions)) {
    queryClient.setQueryData<ProjectArtifactPlacementStateResponse>(
      projectArtifactPlacementCapabilityKey(projectId),
      (state) => (state ? { ...state, projectVersion } : state)
    );
  }
}

type PlacementContext = {
  boardUpdateCounts: (number | undefined)[];
  optimisticBoards: BoardPageSnapshot[];
  previous: [QueryKey, PlacementTreeCache | undefined][];
  previousBoards: BoardPageSnapshot[];
  optimistic: [QueryKey, PlacementTreeCache | undefined][];
  updateCounts: (number | undefined)[];
  scopeAtCall: string;
};

export function useArtifactPlacement(
  projectId: string,
  canPlaceArtifacts = true,
  _options?: {
    board?: {
      items: readonly ArtifactBoardItem[];
      policy: ProjectArtifactLanePolicy | null | undefined;
    };
  }
) {
  const apiClient = useApiClientOptional();
  const fallbackQueryClient = useMemo(() => new QueryClient(), []);
  const queryClient = useQueryClient(
    canPlaceArtifacts ? undefined : fallbackQueryClient
  );
  const owningProjectId = (destinationProjectId: string) =>
    projectId || destinationProjectId;

  const undoMutation = useMutation(
    {
      mutationFn: (response: ProjectArtifactPlacementResponse) => {
        if (!apiClient) {
          throw new Error("Artifact placement requires an API adapter");
        }
        const undoProjectId = owningProjectId(
          response.affectedProjectIds[0] ?? projectId
        );
        if (!undoProjectId) {
          throw new Error("Artifact placement undo has no project to address");
        }
        return apiClient.post<ProjectArtifactPlacementResponse>(
          placementPath(undoProjectId),
          {
            kind: ProjectArtifactPlacementKind.Undo,
            undoOfTransactionId: response.transactionId,
            expectedProjectVersions: response.projectVersions,
            idempotencyKey: globalThis.crypto.randomUUID(),
            source: PlacementSource.Undo,
          }
        );
      },
      onSettled: (data, _error, response) => {
        invalidateArtifactPlacementViews(queryClient, {
          affectedArtifactIds: (data ?? response).affectedArtifactIds,
          affectedProjectIds: (data ?? response).affectedProjectIds,
        });
        refreshCachedPlacementStates(
          queryClient,
          apiClient,
          (data ?? response).affectedProjectIds
        );
      },
      onError: () => {
        toast.error(ARTIFACT_PLACEMENT_FAILED_MESSAGE);
      },
    },
    queryClient
  );

  const placementMutation = useMutation<
    ProjectArtifactPlacementResponse,
    Error,
    ArtifactPlacementIntent,
    PlacementContext
  >(
    {
      mutationFn: async (intent) => {
        if (!apiClient) {
          throw new Error("Artifact placement requires an API adapter");
        }
        const expectedProjectVersions = await readProjectVersions(
          queryClient,
          [
            owningProjectId(intent.destinationProjectId),
            intent.destinationProjectId,
          ],
          intent.expectedProjectVersions,
          (destinationProjectId) =>
            apiClient.get<ProjectArtifactPlacementStateResponse>(
              placementPath(destinationProjectId)
            )
        );
        const request: PlaceProjectArtifactsRequest = {
          ...intent,
          kind: ProjectArtifactPlacementKind.Place,
          expectedProjectVersions,
          idempotencyKey: globalThis.crypto.randomUUID(),
        };
        return apiClient.post<ProjectArtifactPlacementResponse>(
          placementPath(owningProjectId(intent.destinationProjectId)),
          request
        );
      },
      onMutate: async (intent) => {
        const sourceProjectId = owningProjectId(intent.destinationProjectId);
        if (_options?.board && intent.lanePatch) {
          const policyResult = projectBoardLanePolicyResult({
            expectedPolicyRevision: intent.lanePatch.expectedPolicyRevision,
            items: _options.board.items,
            policy: _options.board.policy,
            rootIds: intent.sourceArtifactIds,
            targetLaneId:
              intent.lanePatch.value ??
              (intent.lanePatch.field ===
              ProjectArtifactPlacementGroupField.AssigneeId
                ? PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID
                : PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID),
            targetLaneIdsByRootId: intent.lanePatch.valuesByRootId,
          });
          if (!policyResult.allowed) {
            throw new Error(
              projectArtifactLanePolicyReasonLabel(policyResult.reason)
            );
          }
        }
        const scopeAtCall = currentQueryCacheScope(queryClient);
        await queryClient.cancelQueries({
          queryKey: projectTreeKeys.detail(sourceProjectId),
        });
        await queryClient.cancelQueries({
          queryKey: projectArtifactBoardPageKeys.project(sourceProjectId),
        });
        if (intent.destinationProjectId !== sourceProjectId) {
          await queryClient.cancelQueries({
            queryKey: projectTreeKeys.detail(intent.destinationProjectId),
          });
          await queryClient.cancelQueries({
            queryKey: projectArtifactBoardPageKeys.project(
              intent.destinationProjectId
            ),
          });
        }
        if (currentQueryCacheScope(queryClient) !== scopeAtCall) {
          return {
            boardUpdateCounts: [],
            optimisticBoards: [],
            previous: [],
            previousBoards: [],
            optimistic: [],
            updateCounts: [],
            scopeAtCall,
          };
        }
        const previous = readPlacementCaches(
          queryClient,
          sourceProjectId,
          intent.destinationProjectId
        );
        const previousBoards = readPlacementBoardCaches(
          queryClient,
          sourceProjectId,
          intent.destinationProjectId
        );
        const optimistic = applyOptimisticPlacement(
          queryClient,
          sourceProjectId,
          intent,
          previous
        );
        applyOptimisticBoardPlacement(
          queryClient,
          sourceProjectId,
          intent,
          previousBoards
        );
        const optimisticBoards = readPlacementBoardCaches(
          queryClient,
          sourceProjectId,
          intent.destinationProjectId
        );
        const updateCounts = optimistic.map(
          ([queryKey]) => queryClient.getQueryState(queryKey)?.dataUpdateCount
        );
        const boardUpdateCounts = optimisticBoards.map(
          ([queryKey]) => queryClient.getQueryState(queryKey)?.dataUpdateCount
        );
        return {
          boardUpdateCounts,
          optimisticBoards,
          previous,
          previousBoards,
          optimistic,
          updateCounts,
          scopeAtCall,
        };
      },
      onError: (_error, _intent, context) => {
        restorePlacementPreview(queryClient, context);
        toast.error(ARTIFACT_PLACEMENT_FAILED_MESSAGE);
      },
      onSuccess: (response) => {
        cachePlacementVersions(queryClient, response.projectVersions);
        const message = formatArtifactHierarchyMoveMessage(
          response.descendantCount ?? 0
        );
        if (!response.undoAvailable) {
          toast.success(message);
          return;
        }
        toast.success(message, {
          action: {
            label: ARTIFACT_PLACEMENT_UNDO_LABEL,
            onClick: () => undoMutation.mutate(response),
          },
        });
      },
      onSettled: (response, _error, intent) => {
        if (response) {
          invalidateArtifactPlacementViews(queryClient, response);
        } else {
          invalidateAffectedProjects(queryClient, [
            owningProjectId(intent.destinationProjectId),
          ]);
        }
        refreshCachedPlacementStates(
          queryClient,
          apiClient,
          response?.affectedProjectIds ?? [
            owningProjectId(intent.destinationProjectId),
          ]
        );
      },
    },
    queryClient
  );

  return Object.assign(placementMutation, {
    undo: (response: ProjectArtifactPlacementResponse) =>
      undoMutation.mutate(response),
    undoMutation,
  });
}

function readPlacementCaches(
  queryClient: ReturnType<typeof useQueryClient>,
  sourceProjectId: string,
  destinationProjectId: string
): [QueryKey, PlacementTreeCache][] {
  const readTrees = (projectId: string): [QueryKey, PlacementTreeCache][] =>
    queryClient
      .getQueriesData<unknown>({ queryKey: projectTreeKeys.detail(projectId) })
      .filter((entry): entry is [QueryKey, PlacementTreeCache] =>
        isPlacementTreeCache(entry[1])
      );
  const source = readTrees(sourceProjectId);
  if (destinationProjectId === sourceProjectId) {
    return source;
  }
  return source.concat(readTrees(destinationProjectId));
}

function isPlacementTreeCache(value: unknown): value is PlacementTreeCache {
  return isProjectTreeCacheValue(value) || isProjectTreeRootPages(value);
}

function isProjectTreeCacheValue(value: unknown): value is ProjectTreeResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "nodes" in value &&
    Array.isArray(value.nodes) &&
    "projectVersion" in value &&
    typeof value.projectVersion === "string"
  );
}

function applyOptimisticPlacement(
  queryClient: ReturnType<typeof useQueryClient>,
  sourceProjectId: string,
  intent: ArtifactPlacementIntent,
  previous: [QueryKey, PlacementTreeCache][]
): [QueryKey, PlacementTreeCache | undefined][] {
  if (intent.destinationProjectId === sourceProjectId) {
    return previous.map(
      ([queryKey, tree]): [QueryKey, PlacementTreeCache | undefined] => [
        queryKey,
        queryClient.setQueryData<PlacementTreeCache>(
          queryKey,
          isProjectTreeRootPages(tree)
            ? applyPlacementToRootPages(tree, intent, sourceProjectId)
            : applyPlacementToProjectTree(tree, intent, sourceProjectId)
        ),
      ]
    );
  }
  const trees = previous.filter(
    (entry): entry is [QueryKey, ProjectTreeResponse] =>
      isProjectTreeCacheValue(entry[1])
  );
  const sourceTree = trees.find(([queryKey]) =>
    queryKeyMatchesProject(queryKey, sourceProjectId)
  )?.[1];
  const destinationTree = trees.find(([queryKey]) =>
    queryKeyMatchesProject(queryKey, intent.destinationProjectId)
  )?.[1];
  if (!(sourceTree && destinationTree)) {
    return [];
  }
  const next = applyPlacementAcrossProjectTrees(
    sourceTree,
    destinationTree,
    intent
  );
  const sourceUpdates = trees
    .filter(([queryKey]) => queryKeyMatchesProject(queryKey, sourceProjectId))
    .map(([queryKey]): [QueryKey, PlacementTreeCache | undefined] => [
      queryKey,
      queryClient.setQueryData<PlacementTreeCache>(queryKey, next.source),
    ]);
  return sourceUpdates.concat(
    trees
      .filter(([queryKey]) =>
        queryKeyMatchesProject(queryKey, intent.destinationProjectId)
      )
      .map(([queryKey]): [QueryKey, PlacementTreeCache | undefined] => [
        queryKey,
        queryClient.setQueryData<PlacementTreeCache>(
          queryKey,
          next.destination
        ),
      ])
  );
}

function queryKeyMatchesProject(
  queryKey: QueryKey,
  projectId: string
): boolean {
  return queryKey.includes(projectId);
}

function placementPath(projectId: string): string {
  return `/projects/${projectId}/artifacts/placement`;
}

export async function resolveBoardPlacementVersions(
  get: (<T>(path: string) => Promise<T>) | undefined,
  projectIds: readonly string[],
  rendered: Readonly<Record<string, string>> | undefined
): Promise<Record<string, string>> {
  const versions: Record<string, string> = { ...rendered };
  const missing = [...new Set(projectIds)].filter((id) => !versions[id]);
  if (!get) {
    return versions;
  }
  const reads = await Promise.allSettled(
    missing.map((id) => readProjectPlacementVersion(get, id))
  );
  for (const [index, read] of reads.entries()) {
    const projectId = missing[index];
    if (projectId && read.status === "fulfilled") {
      versions[projectId] = read.value;
    }
  }
  return versions;
}

export async function readProjectPlacementVersion(
  get: <T>(path: string) => Promise<T>,
  projectId: string
): Promise<string> {
  const state = await get<ProjectArtifactPlacementStateResponse>(
    placementPath(projectId)
  );
  return state.projectVersion;
}

async function readProjectVersions(
  queryClient: ReturnType<typeof useQueryClient>,
  projectIds: string[],
  actedOnVersions: Readonly<Record<string, string>> | undefined,
  fetchState: (
    projectId: string
  ) => Promise<ProjectArtifactPlacementStateResponse>
): Promise<Record<string, string>> {
  const versions: Record<string, string> = {};
  for (const projectId of new Set(projectIds)) {
    const actedOnVersion = actedOnVersions?.[projectId];
    if (actedOnVersion) {
      versions[projectId] = actedOnVersion;
      continue;
    }
    const cached = queryClient
      .getQueriesData<ProjectTreeResponse>({
        queryKey: projectTreeKeys.detail(projectId),
      })
      .map(([, tree]) => tree?.projectVersion)
      .find((version): version is string => Boolean(version));
    if (projectId === projectIds[0]) {
      if (!cached) {
        throw new Error(
          "Artifact placement requires the rendered project tree"
        );
      }
      versions[projectId] = cached;
    } else {
      const state = await fetchState(projectId);
      if (state.projectId !== projectId || !state.projectVersion) {
        throw new Error("Destination project version is unavailable");
      }
      versions[projectId] = state.projectVersion;
    }
  }
  return versions;
}

function restorePlacementPreview(
  queryClient: ReturnType<typeof useQueryClient>,
  context: PlacementContext | undefined
): void {
  if (!context || currentQueryCacheScope(queryClient) !== context.scopeAtCall) {
    return;
  }
  for (const [index, [queryKey, data]] of context.previous.entries()) {
    if (
      queryClient.getQueryData(queryKey) === context.optimistic[index]?.[1] &&
      queryClient.getQueryState(queryKey)?.dataUpdateCount ===
        context.updateCounts[index]
    ) {
      queryClient.setQueryData(queryKey, data);
    }
  }
  for (const [index, [queryKey, data]] of context.previousBoards.entries()) {
    if (
      queryClient.getQueryData(queryKey) ===
        context.optimisticBoards[index]?.[1] &&
      queryClient.getQueryState(queryKey)?.dataUpdateCount ===
        context.boardUpdateCounts[index]
    ) {
      queryClient.setQueryData(queryKey, data);
    }
  }
}

function invalidateAffectedProjects(
  queryClient: ReturnType<typeof useQueryClient>,
  projectIds: string[]
): void {
  for (const affectedProjectId of new Set(projectIds)) {
    queryClient.invalidateQueries({
      queryKey: projectTreeKeys.detail(affectedProjectId),
    });
    queryClient.invalidateQueries({
      queryKey: projectArtifactBoardPageKeys.project(affectedProjectId),
    });
  }
}

export function projectArtifactPlacementCapabilityKey(projectId: string) {
  return ["project-artifact-placement", projectId, "capability"] as const;
}

function refreshCachedPlacementStates(
  queryClient: QueryClient,
  apiClient: ReturnType<typeof useApiClientOptional>,
  projectIds: readonly string[]
): void {
  if (!apiClient) {
    return;
  }
  for (const projectId of new Set(projectIds)) {
    if (
      queryClient.getQueryState(
        projectArtifactPlacementCapabilityKey(projectId)
      ) !== undefined
    ) {
      refreshArtifactPlacementState(
        queryClient,
        (path) => apiClient.get<ProjectArtifactPlacementStateResponse>(path),
        projectId
      );
    }
  }
}

export function settleArtifactPlacementState(
  queryClient: QueryClient,
  readState: PlacementStateReader,
  projectId: string
): Promise<void> {
  const state = queryClient.getQueryState(
    projectArtifactPlacementCapabilityKey(projectId)
  );
  if (state?.status === "success") {
    return Promise.resolve();
  }
  return queryClient.fetchQuery(placementStateQuery(readState, projectId)).then(
    () => undefined,
    () => undefined
  );
}

function placementStateQuery(
  readState: PlacementStateReader,
  projectId: string
) {
  return {
    queryKey: projectArtifactPlacementCapabilityKey(projectId),
    queryFn: () => readState(placementPath(projectId)),
    retry: false,
    staleTime: 0,
  };
}
