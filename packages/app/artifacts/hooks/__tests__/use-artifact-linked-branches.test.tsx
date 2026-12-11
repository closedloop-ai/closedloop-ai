// @vitest-environment jsdom

import { LinkType } from "@repo/api/src/types/artifact";
import type { ArtifactLinkedBranch } from "@repo/api/src/types/artifact-linked-branches";
import { invalidateForBulkArtifactMutation } from "@repo/app/documents/hooks/bulk-artifact-invalidation";
import {
  useCreateArtifactLink,
  useDeleteArtifactLink,
} from "@repo/app/documents/hooks/use-artifact-links";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useArtifactLinkedBranches } from "../use-artifact-linked-branches";

const held = vi.hoisted(() => ({
  read: vi.fn(),
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => held.api,
}));
vi.mock("@repo/app/shared/hooks/use-paged-list-source", () => ({
  usePagedListIdentity: () => ({ deploymentId: "test", orgId: "org-a" }),
}));
vi.mock("../../lib/artifact-linked-branches", () => ({
  readArtifactLinkedBranches: held.read,
}));

const LISTED = "00000000-0000-4000-8000-000000000001";
const LEFT_OUT = "00000000-0000-4000-8000-000000000002";
const BRANCH = "00000000-0000-4000-8000-000000000003";

describe("useArtifactLinkedBranches", () => {
  beforeEach(() => {
    held.read.mockReset();
  });

  it("marks a row the read left out as settled, so a background refetch does not report it loading", async () => {
    const first = new Map<string, readonly ArtifactLinkedBranch[]>([
      [LISTED, []],
    ]);
    let finishRefetch: ((value: typeof first) => void) | undefined;
    held.read.mockResolvedValueOnce(first).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRefetch = resolve;
        })
    );
    const client = createTestQueryClient();
    const { result } = renderHook(
      () => useArtifactLinkedBranches([LISTED, LEFT_OUT], true),
      { wrapper: createWrapperWithClient(client) }
    );

    expect(result.current.hasSettledRead(LEFT_OUT)).toBe(false);
    await waitFor(() => expect(result.current.data?.has(LISTED)).toBe(true));
    expect(result.current.data?.has(LEFT_OUT)).toBe(false);

    act(() => {
      client.invalidateQueries();
    });
    await waitFor(() => expect(result.current.isFetching).toBe(true));
    expect(result.current.hasSettledRead(LEFT_OUT)).toBe(true);

    await act(async () => {
      finishRefetch?.(first);
      await Promise.resolve();
    });
  });

  it("does not mark rows settled while a failed read is retried", async () => {
    let failFirst: ((error: Error) => void) | undefined;
    held.read.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failFirst = reject;
        })
    );
    held.read.mockImplementation(() => new Promise(() => undefined));
    const client = createTestQueryClient();
    client.setDefaultOptions({ queries: { retry: 1, retryDelay: 0 } });
    const { result } = renderHook(
      () => useArtifactLinkedBranches([LISTED], true),
      { wrapper: createWrapperWithClient(client) }
    );
    await waitFor(() => expect(held.read).toHaveBeenCalledTimes(1));

    await act(async () => {
      failFirst?.(new Error("blip"));
      await Promise.resolve();
    });
    await waitFor(() => expect(held.read).toHaveBeenCalledTimes(2));

    expect(result.current.isFetching).toBe(true);
    expect(result.current.hasSettledRead(LISTED)).toBe(false);
  });

  describe("re-reads after a link write while the list stays mounted", () => {
    function renderListWithWrites() {
      held.read.mockResolvedValue(
        new Map<string, readonly ArtifactLinkedBranch[]>([[LISTED, []]])
      );
      const client = createTestQueryClient();
      const rendered = renderHook(
        () => ({
          branches: useArtifactLinkedBranches([LISTED], true),
          create: useCreateArtifactLink(),
          remove: useDeleteArtifactLink(),
        }),
        { wrapper: createWrapperWithClient(client) }
      );
      return { client, ...rendered };
    }

    it("after a link is created", async () => {
      held.api.post.mockResolvedValue({ id: "link-1" });
      const { result } = renderListWithWrites();
      await waitFor(() => expect(held.read).toHaveBeenCalledTimes(1));

      await act(async () => {
        await result.current.create.mutateAsync({
          sourceId: LISTED,
          targetId: BRANCH,
          linkType: LinkType.RelatesTo,
        });
      });

      await waitFor(() => expect(held.read).toHaveBeenCalledTimes(2));
    });

    it("after a link is deleted", async () => {
      held.api.delete.mockResolvedValue({ deleted: true });
      const { result } = renderListWithWrites();
      await waitFor(() => expect(held.read).toHaveBeenCalledTimes(1));

      await act(async () => {
        await result.current.remove.mutateAsync("link-1");
      });

      await waitFor(() => expect(held.read).toHaveBeenCalledTimes(2));
    });

    it("after a bulk write commits a linked artifact", async () => {
      const { client } = renderListWithWrites();
      await waitFor(() => expect(held.read).toHaveBeenCalledTimes(1));

      await act(async () => {
        await invalidateForBulkArtifactMutation(client, {
          committedIds: [BRANCH],
        });
      });

      await waitFor(() => expect(held.read).toHaveBeenCalledTimes(2));
    });
  });
});
