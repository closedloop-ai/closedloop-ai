import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { Priority } from "@repo/api/src/types/common";
import { useArtifactPriorityMutation } from "@repo/app/shared/hooks/use-artifact-priority-mutation";
import { createWrapperWithClient } from "@repo/app/shared/test-utils";
import { QueryClient } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

const ROWS_KEY = ["priority-rollback-order-rows"] as const;
const ROW_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ROW_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

type Rows = { items: { id: string; priority: Priority | null }[] };

function newClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
      mutations: { retry: false },
    },
  });
}

function deferred() {
  let resolve: () => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

describe("useArtifactPriorityMutation rollback ordering", () => {
  it("keeps a later successful write when an earlier write fails afterwards", async () => {
    const client = newClient();
    const initial: Rows = {
      items: [
        { id: ROW_A, priority: Priority.Low },
        { id: ROW_B, priority: Priority.Low },
      ],
    };
    client.setQueryData(ROWS_KEY, initial);
    const writes = new Map([
      [ROW_A, deferred()],
      [ROW_B, deferred()],
    ]);
    const { result } = renderHook(
      () =>
        useArtifactPriorityMutation({
          queryKeyRoots: [ROWS_KEY],
          surface: ArtifactStatusEditSurface.InlineCell,
          write: (id) => writes.get(id)?.promise ?? Promise.resolve(),
        }),
      { wrapper: createWrapperWithClient(client) }
    );

    let first: Promise<void> = Promise.resolve();
    let second: Promise<void> = Promise.resolve();
    await act(async () => {
      first = result.current
        .mutateAsync({ artifactId: ROW_A, priority: Priority.High })
        .catch(() => undefined);
      await Promise.resolve();
      second = result.current.mutateAsync({
        artifactId: ROW_B,
        priority: Priority.Urgent,
      });
      await Promise.resolve();
    });
    await act(async () => {
      writes.get(ROW_B)?.resolve();
      await second;
      writes.get(ROW_A)?.reject(new Error("refused"));
      await first;
    });

    const rows = client.getQueryData<Rows>(ROWS_KEY);
    expect(rows?.items.find((row) => row.id === ROW_B)?.priority).toBe(
      Priority.Urgent
    );
  });

  it("restores the snapshot when no later write touched the entry", async () => {
    const client = newClient();
    const initial: Rows = { items: [{ id: ROW_A, priority: Priority.Low }] };
    client.setQueryData(ROWS_KEY, initial);
    const { result } = renderHook(
      () =>
        useArtifactPriorityMutation({
          queryKeyRoots: [ROWS_KEY],
          surface: ArtifactStatusEditSurface.InlineCell,
          write: () => Promise.reject(new Error("refused")),
        }),
      { wrapper: createWrapperWithClient(client) }
    );

    await act(() =>
      result.current
        .mutateAsync({ artifactId: ROW_A, priority: Priority.High })
        .catch(() => undefined)
    );

    expect(client.getQueryData(ROWS_KEY)).toEqual(initial);
  });
});
