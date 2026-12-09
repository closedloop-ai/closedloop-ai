import type { ProjectArtifactBoardPageResponse } from "@repo/api/src/types/project-artifact-board-page";
import { type Mock, vi } from "vitest";

type MetadataCall = {
  artifacts: readonly { id: string }[];
  includePeople: boolean;
  includeRelatedSessions: boolean;
};

export type BoardSurfaceMocks = {
  apiGet: Mock;
  boardPageArgs: unknown[][];
  boardQuery: {
    data: ProjectArtifactBoardPageResponse | undefined;
    error: Error | null;
    fetchNextPage: Mock;
    hasNextPage: boolean;
    isFetchNextPageError: boolean;
    isFetchingNextPage: boolean;
    isLoading: boolean;
    isLoadingError: boolean;
    isSuccess: boolean;
  };
  metadata: {
    calls: MetadataCall[];
    commentCount: number | undefined;
    relatedTotal: number | undefined;
  };
  move: {
    data: unknown;
    error: Error | null;
    isPending: boolean;
    mutate: Mock;
    undo: Mock;
    undoMutation: { isPending: boolean };
    variables: undefined;
  };
  navigate: Mock;
  projects: Array<{ id: string; name: string }>;
  sharedStatusEnabled: boolean;
};

export const boardSurfaceMocks: BoardSurfaceMocks = {
  apiGet: vi.fn(),
  boardPageArgs: [],
  boardQuery: {
    data: undefined,
    error: null,
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchNextPageError: false,
    isFetchingNextPage: false,
    isLoading: false,
    isLoadingError: false,
    isSuccess: false,
  },
  metadata: { calls: [], commentCount: undefined, relatedTotal: undefined },
  move: {
    data: undefined,
    error: null,
    isPending: false,
    mutate: vi.fn(),
    undo: vi.fn(),
    undoMutation: { isPending: false },
    variables: undefined,
  },
  navigate: vi.fn(),
  projects: [],
  sharedStatusEnabled: false,
};

export async function boardPageHookModule() {
  const actual = await vi.importActual<
    typeof import("@repo/app/projects/hooks/use-project-artifact-board-page")
  >("@repo/app/projects/hooks/use-project-artifact-board-page");
  return {
    projectArtifactBoardPageKeys: actual.projectArtifactBoardPageKeys,
    useProjectArtifactBoardPage: (...args: unknown[]) => {
      boardSurfaceMocks.boardPageArgs.push(args);
      return boardSurfaceMocks.boardQuery;
    },
  };
}

export async function placementHookModule() {
  const actual = await vi.importActual<
    typeof import("@repo/app/projects/hooks/use-artifact-placement")
  >("@repo/app/projects/hooks/use-artifact-placement");
  return {
    resolveBoardPlacementVersions: actual.resolveBoardPlacementVersions,
    useArtifactPlacement: () => boardSurfaceMocks.move,
  };
}

export function apiClientOptionalModule() {
  return { useApiClientOptional: () => ({ get: boardSurfaceMocks.apiGet }) };
}

export function boardAnalyticsModule() {
  return { useProjectArtifactBoardAnalytics: () => undefined };
}

export function listMetadataModule() {
  return {
    useProjectArtifactMetadata: (input: MetadataCall) => {
      const { metadata } = boardSurfaceMocks;
      metadata.calls.push(input);
      const read = { isLoading: false };
      return {
        peopleByArtifactId: new Map(
          metadata.commentCount === undefined
            ? []
            : input.artifacts.map((artifact) => [
                artifact.id,
                { commentCount: metadata.commentCount },
              ])
        ),
        peopleReads: {
          branches: read,
          deployments: read,
          documents: read,
          sessions: read,
        },
        relatedSessions: {
          data:
            metadata.relatedTotal === undefined
              ? undefined
              : {
                  results: Object.fromEntries(
                    input.artifacts.map((artifact) => [
                      artifact.id,
                      { items: [], total: metadata.relatedTotal },
                    ])
                  ),
                },
          isLoading: false,
        },
      };
    },
  };
}

export function projectsHookModule() {
  return { useProjects: () => ({ data: boardSurfaceMocks.projects }) };
}

export function navigationModule() {
  return { useNavigation: () => ({ navigate: boardSurfaceMocks.navigate }) };
}

export function orgPathModule() {
  return { useOrgPath: () => (path: string) => `/acme${path}` };
}
