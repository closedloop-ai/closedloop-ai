import { LinkType } from "@repo/api/src/types/artifact";
import { DocumentType } from "@repo/api/src/types/document";
import { documentKeys } from "@repo/app/documents/hooks/document-keys";
import {
  artifactLinkKeys,
  useCreateArtifactLink,
  useDeleteArtifactLink,
} from "@repo/app/documents/hooks/use-artifact-links";
import { useDeleteDocument } from "@repo/app/documents/hooks/use-documents";
import { projectArtifactBoardPageKeys } from "@repo/app/projects/hooks/use-project-artifact-board-page";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import type { QueryClient } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => mocks.apiClient,
}));

const ISSUE_A = "issue-a";
const ISSUE_B = "issue-b";
const ISSUES_LIST_KEY = documentKeys.list({ types: [DocumentType.Feature] });

function seededClient(): QueryClient {
  const queryClient = createTestQueryClient();
  vi.spyOn(queryClient, "invalidateQueries");
  return queryClient;
}

function isKeyStale(
  queryClient: QueryClient,
  key: readonly unknown[]
): boolean {
  return vi
    .mocked(queryClient.invalidateQueries)
    .mock.calls.some(([filters]) => {
      const prefix = filters?.queryKey;
      return (
        Array.isArray(prefix) &&
        prefix.length <= key.length &&
        prefix.every(
          (part, index) => JSON.stringify(part) === JSON.stringify(key[index])
        )
      );
    });
}

beforeEach(() => {
  mocks.apiClient.post.mockResolvedValue({ id: "link-1" });
  mocks.apiClient.delete.mockResolvedValue({ deleted: true });
});

describe("document list dependency counts after a link write (ISS-13603)", () => {
  it("leaves the issue list stale when a BLOCKS link is created", async () => {
    const queryClient = seededClient();
    const { result } = renderHook(() => useCreateArtifactLink(), {
      wrapper: createWrapperWithClient(queryClient),
    });

    await act(() =>
      result.current.mutateAsync({
        sourceId: ISSUE_A,
        targetId: ISSUE_B,
        linkType: LinkType.Blocks,
      })
    );

    expect(isKeyStale(queryClient, ISSUES_LIST_KEY)).toBe(true);
  });

  it("leaves the issue list fresh when a link of another type is created", async () => {
    const queryClient = seededClient();
    const { result } = renderHook(() => useCreateArtifactLink(), {
      wrapper: createWrapperWithClient(queryClient),
    });

    await act(() =>
      result.current.mutateAsync({
        sourceId: ISSUE_A,
        targetId: ISSUE_B,
        linkType: LinkType.RelatesTo,
      })
    );

    expect(isKeyStale(queryClient, ISSUES_LIST_KEY)).toBe(false);
  });

  it.each([
    [LinkType.Blocks, true],
    [LinkType.RelatesTo, false],
  ])(
    "on deleting a cached %s link, leaves the issue list stale: %s",
    async (linkType, stale) => {
      const queryClient = seededClient();
      queryClient.setQueryData(
        artifactLinkKeys.list({ artifactId: ISSUE_A, resolved: true }),
        [{ id: "link-1", sourceId: ISSUE_A, targetId: ISSUE_B, linkType }]
      );
      const { result } = renderHook(() => useDeleteArtifactLink(), {
        wrapper: createWrapperWithClient(queryClient),
      });

      await act(() => result.current.mutateAsync("link-1"));

      expect(isKeyStale(queryClient, ISSUES_LIST_KEY)).toBe(stale);
    }
  );

  it("leaves the issue list stale when a link this client never cached is deleted", async () => {
    const queryClient = seededClient();
    const { result } = renderHook(() => useDeleteArtifactLink(), {
      wrapper: createWrapperWithClient(queryClient),
    });

    await act(() => result.current.mutateAsync("link-1"));

    expect(isKeyStale(queryClient, ISSUES_LIST_KEY)).toBe(true);
  });

  it("leaves the issue list stale when the blocked document is deleted", async () => {
    const queryClient = seededClient();
    const { result } = renderHook(() => useDeleteDocument(), {
      wrapper: createWrapperWithClient(queryClient),
    });

    await act(() => result.current.mutateAsync(ISSUE_B));

    expect(isKeyStale(queryClient, ISSUES_LIST_KEY)).toBe(true);
  });
});

describe("project board reads after a PRODUCES link write (ISS-13822)", () => {
  const BOARD_KEY = [...projectArtifactBoardPageKeys.project("project-1"), "x"];

  it.each([
    [LinkType.Produces, true],
    [LinkType.Blocks, false],
    [LinkType.RelatesTo, false],
  ] as const)(
    "AC-3 a created %s link leaves a cached board stale: %s",
    async (linkType, stale) => {
      const queryClient = seededClient();
      const { result } = renderHook(() => useCreateArtifactLink(), {
        wrapper: createWrapperWithClient(queryClient),
      });

      await act(() =>
        result.current.mutateAsync({
          sourceId: ISSUE_A,
          targetId: ISSUE_B,
          linkType,
        })
      );

      expect(isKeyStale(queryClient, BOARD_KEY)).toBe(stale);
    }
  );

  it.each([
    [LinkType.Produces, true],
    [LinkType.Blocks, false],
  ] as const)(
    "AC-3 a deleted %s link leaves a cached board stale: %s",
    async (linkType, stale) => {
      const queryClient = seededClient();
      queryClient.setQueryData(
        artifactLinkKeys.list({ artifactId: ISSUE_A, resolved: true }),
        [{ id: "link-1", sourceId: ISSUE_A, targetId: ISSUE_B, linkType }]
      );
      const { result } = renderHook(() => useDeleteArtifactLink(), {
        wrapper: createWrapperWithClient(queryClient),
      });

      await act(() => result.current.mutateAsync("link-1"));

      expect(isKeyStale(queryClient, BOARD_KEY)).toBe(stale);
    }
  );

  it("AC-3 a deleted link this client never cached leaves a cached board stale", async () => {
    const queryClient = seededClient();
    const { result } = renderHook(() => useDeleteArtifactLink(), {
      wrapper: createWrapperWithClient(queryClient),
    });

    await act(() => result.current.mutateAsync("link-1"));

    expect(isKeyStale(queryClient, BOARD_KEY)).toBe(true);
  });
});
