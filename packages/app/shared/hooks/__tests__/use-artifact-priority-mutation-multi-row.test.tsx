import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { Priority } from "@repo/api/src/types/common";
import { useArtifactPriorityMutation } from "@repo/app/shared/hooks/use-artifact-priority-mutation";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

const FIRST = "first";
const SECOND = "second";
const ROWS_KEY = ["iss13164-priority-multi-row"] as const;

type Rows = { items: { id: string; priority: Priority | null }[] };

describe("useArtifactPriorityMutation with several rows at once", () => {
  it("rolls back only the row that failed", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    client.setQueryData<Rows>(ROWS_KEY, {
      items: [
        { id: FIRST, priority: Priority.Low },
        { id: SECOND, priority: Priority.Low },
      ],
    });
    let failFirst: (error: Error) => void = () => undefined;
    const firstWrite = new Promise<void>((_resolve, reject) => {
      failFirst = reject;
    });
    const { result } = renderHook(
      () =>
        useArtifactPriorityMutation({
          queryKeyRoots: [ROWS_KEY],
          surface: ArtifactStatusEditSurface.InlineCell,
          toast: { suppressDefaultErrorToast: true },
          write: () => firstWrite,
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      }
    );
    const shown = (id: string) =>
      client.getQueryData<Rows>(ROWS_KEY)?.items.find((row) => row.id === id)
        ?.priority;

    let outcome: Promise<unknown> = Promise.resolve();
    act(() => {
      outcome = result.current
        .mutateAsync({
          artifactId: FIRST,
          priority: Priority.High,
          expectedPriority: Priority.Low,
        })
        .catch((error: unknown) => error);
    });
    await waitFor(() => expect(shown(FIRST)).toBe(Priority.High));

    act(() => {
      client.setQueryData<Rows>(ROWS_KEY, (cached) => ({
        items: (cached?.items ?? []).map((row) =>
          row.id === SECOND ? { ...row, priority: Priority.High } : row
        ),
      }));
    });

    await act(async () => {
      failFirst(new Error("refused"));
      await outcome;
    });

    expect(shown(FIRST)).toBe(Priority.Low);
    expect(shown(SECOND)).toBe(Priority.High);
  });

  it("invalidates the rows' reads once, after the last write in flight settles", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    client.setQueryData<Rows>(ROWS_KEY, {
      items: [
        { id: FIRST, priority: Priority.Low },
        { id: SECOND, priority: Priority.Low },
      ],
    });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const release: Record<string, () => void> = {};
    const { result } = renderHook(
      () =>
        useArtifactPriorityMutation({
          queryKeyRoots: [ROWS_KEY],
          surface: ArtifactStatusEditSurface.Bulk,
          toast: { suppressDefaultErrorToast: true },
          write: (id) =>
            new Promise<void>((resolve) => {
              release[id] = resolve;
            }),
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      }
    );

    let writes: Promise<unknown>[] = [];
    act(() => {
      writes = [FIRST, SECOND].map((artifactId) =>
        result.current.mutateAsync({
          artifactId,
          priority: Priority.High,
          expectedPriority: Priority.Low,
        })
      );
    });
    await waitFor(() => expect(Object.keys(release)).toHaveLength(2));

    await act(async () => {
      release[FIRST]?.();
      await writes[0];
    });
    expect(invalidate).not.toHaveBeenCalled();

    await act(async () => {
      release[SECOND]?.();
      await writes[1];
    });
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ROWS_KEY });
  });
});
