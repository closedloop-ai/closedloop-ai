import { useArtifactPlacementPermission } from "@repo/app/projects/hooks/use-artifact-placement";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const PROJECT_A = "11111111-1111-4111-8111-111111111111";
const PROJECT_B = "22222222-2222-4222-8222-222222222222";
const PROJECT_C = "33333333-3333-4333-8333-333333333333";

function reader(canPlaceArtifacts: boolean) {
  return vi.fn((path: string) =>
    Promise.resolve({
      projectId: path.split("/")[2] ?? "",
      projectVersion: "version-1",
      canPlaceArtifacts,
    })
  );
}

function renderPermission(
  projectIds: readonly string[],
  readState: ReturnType<typeof reader> | null
) {
  const queryClient = createTestQueryClient();
  const settled = () =>
    waitFor(() => {
      expect(
        queryClient
          .getQueryCache()
          .getAll()
          .map((query) => query.state.status)
      ).not.toContain("pending");
      expect(queryClient.isFetching()).toBe(0);
    });
  const rendered = renderHook(
    ({ ids }: { ids: readonly string[] }) =>
      useArtifactPlacementPermission(ids, readState, queryClient),
    {
      initialProps: { ids: projectIds },
      wrapper: createWrapperWithClient(queryClient),
    }
  );
  return { ...rendered, settled };
}

describe("useArtifactPlacementPermission", () => {
  it("asks about one project however many the list shows, and says yes once the server does", async () => {
    const readState = reader(true);
    const { result } = renderPermission(
      [PROJECT_A, PROJECT_B, PROJECT_C],
      readState
    );

    expect(result.current).toBe(false);
    await waitFor(() => expect(result.current).toBe(true));
    expect(readState.mock.calls).toEqual([
      [`/projects/${PROJECT_A}/artifacts/placement`],
    ]);
  });

  it("does not ask again when the list moves on to other projects", async () => {
    const readState = reader(true);
    const { result, rerender } = renderPermission([PROJECT_A], readState);
    await waitFor(() => expect(result.current).toBe(true));

    rerender({ ids: [PROJECT_B, PROJECT_C] });

    expect(result.current).toBe(true);
    expect(readState).toHaveBeenCalledTimes(1);
  });

  it("says no when the server says the viewer may not place", async () => {
    const readState = reader(false);
    const { result, settled } = renderPermission([PROJECT_A], readState);

    await settled();
    expect(readState).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(false);
  });

  it("says no when the read fails", async () => {
    const readState = vi.fn(() => Promise.reject(new Error("refused")));
    const { result, settled } = renderPermission(
      [PROJECT_A],
      readState as never
    );

    await settled();
    expect(readState).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(false);
  });

  it("asks nothing while the list shows no project", () => {
    const readState = reader(true);
    const { result } = renderPermission([], readState);

    expect(result.current).toBe(false);
    expect(readState).not.toHaveBeenCalled();
  });
});
