// @vitest-environment jsdom

import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import { Priority } from "@repo/api/src/types/common";
import { IssueStatus } from "@repo/api/src/types/document";
import {
  PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
  PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID,
} from "@repo/api/src/types/project-artifact-board-move";
import {
  ProjectArtifactBoardGroup,
  type ProjectArtifactBoardPageResponse,
} from "@repo/api/src/types/project-artifact-board-page";
import {
  PROJECT_ARTIFACT_LANE_POLICY_VERSION,
  ProjectArtifactLanePolicyReason,
  projectArtifactLanePolicyReasonLabel,
} from "@repo/api/src/types/project-artifact-lane-policy";
import {
  ProjectArtifactPlacementGroupField,
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import { projectTreeKeys } from "@repo/app/projects/hooks/project-tree-keys";
import {
  type ArtifactPlacementIntent,
  useArtifactPlacement,
} from "@repo/app/projects/hooks/use-artifact-placement";
import { projectArtifactBoardPageKeys } from "@repo/app/projects/hooks/use-project-artifact-board-page";
import { ARTIFACT_PLACEMENT_FAILED_MESSAGE } from "@repo/app/projects/lib/artifact-placement-copy";
import type { ArtifactBoardItem } from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-model";
import { makeQueryClient } from "@repo/app/shared/query/query-client";
import { makeRawArtifact } from "@repo/app/shared/test-fixtures/documents";
import { createWrapperWithClient } from "@repo/app/shared/test-utils";
import type { QueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn() },
  apiAvailable: true,
  toastError: vi.fn(),
  toastSuccess:
    vi.fn<
      (message: string, options?: { action?: { onClick: () => void } }) => void
    >(),
}));

vi.mock("@repo/app/shared/api/use-api-client-optional", () => ({
  useApiClientOptional: () => (h.apiAvailable ? h.api : null),
}));
vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { success: h.toastSuccess, error: h.toastError },
}));

const PROJECT_ID = "00000000-0000-4000-8000-000000000010";
const DESTINATION_ID = "00000000-0000-4000-8000-000000000020";
const OWNER_ID = "00000000-0000-4000-8000-000000000040";

type BoardData = {
  pageParams: (string | null)[];
  pages: ProjectArtifactBoardPageResponse[];
};

function tree(...ids: string[]): ProjectTreeResponse {
  return {
    nodes: ids.map((id) => ({
      root: makeRawArtifact(ArtifactType.Document, {
        id,
        name: id,
        projectId: PROJECT_ID,
      }),
      children: [],
    })),
    externalParents: [],
    projectVersion: "source-v1",
  };
}

function card(
  id: string,
  priority: Priority | null,
  assigneeId: string | null
) {
  const timestamp = new Date("2026-10-19T00:00:00.000Z");
  return {
    artifact: {
      assignee: null,
      assigneeId,
      createdAt: timestamp,
      createdById: null,
      dueDate: null,
      externalUrl: null,
      id,
      name: id,
      organizationId: "organization",
      priority,
      projectId: PROJECT_ID,
      slug: `ISS-${id}`,
      sortOrder: 0,
      status: IssueStatus.Todo,
      subtype: ArtifactSubtype.Feature,
      type: ArtifactType.Document,
      updatedAt: timestamp,
    },
    descendantCount: 0,
  };
}

function priorityBoard(): BoardData {
  return {
    pageParams: [null],
    pages: [
      {
        lanes: [
          {
            cards: [card("source", Priority.High, null)],
            complete: true,
            count: 1,
            id: Priority.High,
            label: "High",
          },
          {
            cards: [],
            complete: true,
            count: 0,
            id: PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
            label: "No priority",
          },
        ],
        populationRevision: "a".repeat(64),
        rootIds: ["source"],
      },
    ],
  };
}

function assigneeBoard(): BoardData {
  return {
    pageParams: [null],
    pages: [
      {
        lanes: [
          {
            cards: [card("source", null, OWNER_ID)],
            complete: true,
            count: 1,
            id: OWNER_ID,
            label: "Owner",
          },
          {
            cards: [],
            complete: true,
            count: 0,
            id: PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID,
            label: "Unassigned",
          },
        ],
        populationRevision: "a".repeat(64),
        rootIds: ["source"],
      },
    ],
  };
}

function rootIntent(
  overrides: Partial<ArtifactPlacementIntent> = {}
): ArtifactPlacementIntent {
  return {
    sourceArtifactIds: ["source"],
    destinationProjectId: PROJECT_ID,
    position: ProjectArtifactPlacementPosition.Root,
    source: ProjectArtifactPlacementSource.Pointer,
    expectedProjectVersions: { [PROJECT_ID]: "acted-on-v1" },
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function lanesOf(queryClient: QueryClient, key: readonly unknown[]) {
  return queryClient.getQueryData<BoardData>(key)?.pages[0]?.lanes;
}

function placed(undoAvailable: boolean) {
  return {
    placed: true,
    transactionId: "00000000-0000-4000-8000-000000000031",
    affectedArtifactIds: ["source"],
    affectedProjectIds: [PROJECT_ID],
    projectVersions: { [PROJECT_ID]: "source-v2" },
    placement: rootIntent(),
    replayed: false,
    undoAvailable,
  };
}

function mountHook(
  queryClient: QueryClient,
  canPlace = true,
  board?: Parameters<typeof useArtifactPlacement>[2]
) {
  return renderHook(() => useArtifactPlacement(PROJECT_ID, canPlace, board), {
    wrapper: createWrapperWithClient(queryClient),
  });
}

describe("useArtifactPlacement branch coverage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.apiAvailable = true;
    h.api.get.mockResolvedValue({
      projectId: DESTINATION_ID,
      projectVersion: "destination-v1",
    });
  });

  it("refuses without an API adapter", async () => {
    h.apiAvailable = false;
    const queryClient = makeQueryClient();
    const { result } = mountHook(queryClient);
    act(() => result.current.mutate(rootIntent()));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe(
      "Artifact placement requires an API adapter"
    );
    expect(h.toastError).toHaveBeenCalledWith(
      ARTIFACT_PLACEMENT_FAILED_MESSAGE
    );
  });

  it("refuses when the source tree was never rendered", async () => {
    const queryClient = makeQueryClient();
    const { result } = mountHook(queryClient);
    act(() =>
      result.current.mutate(rootIntent({ expectedProjectVersions: undefined }))
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe(
      "Artifact placement requires the rendered project tree"
    );
    expect(h.api.post).not.toHaveBeenCalled();
  });

  it("refuses when the destination state names another project", async () => {
    h.api.get.mockResolvedValue({
      projectId: "someone-else",
      projectVersion: "v",
    });
    const queryClient = makeQueryClient();
    const { result } = mountHook(queryClient);
    act(() =>
      result.current.mutate(
        rootIntent({ destinationProjectId: DESTINATION_ID })
      )
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe(
      "Destination project version is unavailable"
    );
    expect(h.api.post).not.toHaveBeenCalled();
  });

  it("uses an isolated client when placement is not permitted, leaving the shared cache alone", async () => {
    const queryClient = makeQueryClient({ gcTime: Number.POSITIVE_INFINITY });
    const original = tree("a", "source");
    queryClient.setQueryData(projectTreeKeys.detail(PROJECT_ID), original);
    const { result } = mountHook(queryClient, false);
    act(() =>
      result.current.mutate(rootIntent({ expectedProjectVersions: undefined }))
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe(
      "Artifact placement requires the rendered project tree"
    );
    expect(queryClient.getQueryData(projectTreeKeys.detail(PROJECT_ID))).toBe(
      original
    );
  });

  it("blocks a board move the lane policy rejects, before any request", async () => {
    const queryClient = makeQueryClient();
    const items: ArtifactBoardItem[] = [
      {
        fieldValues: {},
        id: "source",
        laneId: OWNER_ID,
        parentId: null,
        rootId: "source",
        slug: "",
        title: "source",
        typeLabel: "Issue",
      },
    ];
    const { result } = mountHook(queryClient, true, {
      board: {
        items,
        policy: {
          field: ProjectArtifactPlacementGroupField.AssigneeId,
          revision: "r1",
          version: PROJECT_ARTIFACT_LANE_POLICY_VERSION,
          wipLimitByLane: { [PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID]: 0 },
        },
      },
    });
    act(() =>
      result.current.mutate(
        rootIntent({
          lanePatch: {
            field: ProjectArtifactPlacementGroupField.AssigneeId,
            value: null,
          },
        })
      )
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe(
      projectArtifactLanePolicyReasonLabel(
        ProjectArtifactLanePolicyReason.WipLimitReached
      )
    );
    expect(h.api.post).not.toHaveBeenCalled();
  });

  it("previews a priority clear into the no-priority lane", async () => {
    const pending = deferred<ReturnType<typeof placed>>();
    h.api.post.mockReturnValue(pending.promise);
    const queryClient = makeQueryClient({ gcTime: Number.POSITIVE_INFINITY });
    const key = projectArtifactBoardPageKeys.detail(
      PROJECT_ID,
      ProjectArtifactBoardGroup.Priority
    );
    queryClient.setQueryData(key, priorityBoard());
    const { result } = mountHook(queryClient, true, {
      board: { items: [], policy: null },
    });
    act(() =>
      result.current.mutate(
        rootIntent({
          lanePatch: {
            field: ProjectArtifactPlacementGroupField.Priority,
            value: null,
          },
        })
      )
    );
    await waitFor(() => {
      const lanes = lanesOf(queryClient, key);
      expect(lanes?.[0]).toMatchObject({ count: 0, cards: [] });
      expect(lanes?.[1]?.count).toBe(1);
      expect(lanes?.[1]?.cards[0]?.artifact.id).toBe("source");
    });
    pending.resolve(placed(false));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it("previews an owner clear into the Unassigned lane", async () => {
    h.api.post.mockReturnValue(deferred<never>().promise);
    const queryClient = makeQueryClient({ gcTime: Number.POSITIVE_INFINITY });
    const key = projectArtifactBoardPageKeys.detail(
      PROJECT_ID,
      ProjectArtifactBoardGroup.Assignee
    );
    queryClient.setQueryData(key, assigneeBoard());
    const { result } = mountHook(queryClient);
    act(() =>
      result.current.mutate(
        rootIntent({
          lanePatch: {
            field: ProjectArtifactPlacementGroupField.AssigneeId,
            value: null,
          },
        })
      )
    );
    await waitFor(() => {
      const lanes = lanesOf(queryClient, key);
      expect(lanes?.[1]?.cards[0]?.artifact.id).toBe("source");
      expect(lanes?.[0]?.cards).toHaveLength(0);
    });
  });

  it("keeps a card in its own owner lane when the patch is for another field", async () => {
    h.api.post.mockReturnValue(deferred<never>().promise);
    const queryClient = makeQueryClient({ gcTime: Number.POSITIVE_INFINITY });
    const key = projectArtifactBoardPageKeys.detail(
      PROJECT_ID,
      ProjectArtifactBoardGroup.Assignee
    );
    const original = assigneeBoard();
    queryClient.setQueryData(key, original);
    const { result } = mountHook(queryClient);
    act(() =>
      result.current.mutate(
        rootIntent({
          lanePatch: {
            field: ProjectArtifactPlacementGroupField.Status,
            value: IssueStatus.Done,
          },
        })
      )
    );
    await waitFor(() => expect(h.api.post).toHaveBeenCalled());
    const lanes = lanesOf(queryClient, key);
    expect(lanes?.[0]?.cards[0]?.artifact.id).toBe("source");
    expect(lanes?.[0]?.count).toBe(1);
  });

  it("leaves the board untouched when a Before target is not loaded", async () => {
    h.api.post.mockReturnValue(deferred<never>().promise);
    const queryClient = makeQueryClient({ gcTime: Number.POSITIVE_INFINITY });
    const key = projectArtifactBoardPageKeys.detail(
      PROJECT_ID,
      ProjectArtifactBoardGroup.Priority
    );
    const original = priorityBoard();
    queryClient.setQueryData(key, original);
    const { result } = mountHook(queryClient);
    act(() =>
      result.current.mutate(
        rootIntent({
          position: ProjectArtifactPlacementPosition.Before,
          targetArtifactId: "not-loaded",
        })
      )
    );
    await waitFor(() => expect(h.api.post).toHaveBeenCalled());
    expect(queryClient.getQueryData(key)).toBe(original);
  });

  it("removes a card nested Inside another root from the board's roots", async () => {
    h.api.post.mockReturnValue(deferred<never>().promise);
    const queryClient = makeQueryClient({ gcTime: Number.POSITIVE_INFINITY });
    const key = projectArtifactBoardPageKeys.detail(
      PROJECT_ID,
      ProjectArtifactBoardGroup.Priority
    );
    queryClient.setQueryData(key, priorityBoard());
    const { result } = mountHook(queryClient);
    act(() =>
      result.current.mutate(
        rootIntent({
          position: ProjectArtifactPlacementPosition.Inside,
          targetArtifactId: "parent",
        })
      )
    );
    await waitFor(() => {
      const data = queryClient.getQueryData<BoardData>(key);
      expect(data?.pages[0]?.rootIds).toEqual([]);
      expect(data?.pages[0]?.lanes[0]).toMatchObject({ count: 0, cards: [] });
    });
  });

  it("does not preview a cross-project move whose destination tree is not cached", async () => {
    h.api.post.mockReturnValue(deferred<never>().promise);
    const queryClient = makeQueryClient({ gcTime: Number.POSITIVE_INFINITY });
    const original = tree("a", "source");
    queryClient.setQueryData(projectTreeKeys.detail(PROJECT_ID), original);
    const { result } = mountHook(queryClient);
    act(() =>
      result.current.mutate(
        rootIntent({ destinationProjectId: DESTINATION_ID })
      )
    );
    await waitFor(() => expect(h.api.post).toHaveBeenCalled());
    expect(queryClient.getQueryData(projectTreeKeys.detail(PROJECT_ID))).toBe(
      original
    );
  });

  it("toasts a failed undo", async () => {
    h.api.post
      .mockResolvedValueOnce(placed(true))
      .mockRejectedValueOnce(new Error("undo refused"));
    const queryClient = makeQueryClient();
    const { result } = mountHook(queryClient);
    act(() => result.current.mutate(rootIntent()));
    await waitFor(() => expect(h.toastSuccess).toHaveBeenCalled());
    const options = h.toastSuccess.mock.calls[0]?.[1];
    const undo = options?.action?.onClick;
    if (!undo) {
      throw new Error("Expected an undo action");
    }
    act(() => undo());
    await waitFor(() =>
      expect(h.toastError).toHaveBeenCalledWith(
        ARTIFACT_PLACEMENT_FAILED_MESSAGE
      )
    );
    expect(h.api.post).toHaveBeenCalledTimes(2);
  });
});
