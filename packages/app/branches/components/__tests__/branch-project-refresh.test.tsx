import { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { createTestQueryClient } from "@repo/app/shared/test-utils";
import { useQuery } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { BranchesDataSourceProvider } from "../../data-source/provider";
import { branchRowQueryKeys } from "../../hooks/branch-query-keys";
import { wireRow } from "../../lib/__tests__/approved-branch-fixtures";
import { adaptBranchRow } from "../../lib/branch-row-adapter";
import { branchProjectRow } from "../branch-shell-details-write-rows";
import { BranchesTable } from "../branches-table";
import {
  inertBranchesDataSource,
  makeDetail,
} from "./branch-detail-page.fixtures";

const artifactId = "33333333-3333-4333-8333-333333333331";
const projectA = {
  id: "44444444-4444-4444-8444-444444444441",
  name: "Desktop MLP",
  slug: "PRO-1",
};
const projectB = {
  id: "44444444-4444-4444-8444-444444444442",
  name: "Branches",
  slug: "PRO-2",
};
const moveSchema = z.object({ targetProjectId: z.string().nullable() });
const surfaces = [
  { name: "grid", surface: ArtifactStatusEditSurface.InlineCell },
  { name: "Details", surface: ArtifactStatusEditSurface.Detail },
] as const;

describe.each(surfaces)(
  "Branch $name project refresh (ISS-12411)",
  ({ name, surface }) => {
    it.each([false, true])(
      "sets, changes, and clears only after the authoritative read, injected client: %s",
      async (injected) => {
        const harness = mount(name, injected);
        const user = userEvent.setup();
        await screen.findByRole("combobox");

        for (const [before, after] of [
          [null, projectA],
          [projectA, projectB],
          [projectB, null],
        ] as const) {
          const trigger = screen.getByRole("combobox");
          await user.click(trigger);
          await user.click(
            await screen.findByRole("option", {
              name: after ? new RegExp(`^${after.name}`) : "Clear selection",
            })
          );
          await waitFor(() => expect(trigger).toBeDisabled());
          expect(trigger).toHaveAccessibleName(
            before ? `Project: ${before.name}` : "Project: Select project…"
          );
          await act(async () => harness.completeMove());
          await waitFor(() =>
            expect(harness.read).toHaveBeenCalledTimes(
              harness.requests.length + 1
            )
          );
          expect(trigger).toHaveAccessibleName(
            before ? `Project: ${before.name}` : "Project: Select project…"
          );
          await act(async () => harness.completeRead());
          await waitFor(() =>
            expect(screen.getByRole("combobox")).toHaveAccessibleName(
              after ? `Project: ${after.name}` : "Project: Select project…"
            )
          );
          await waitFor(() =>
            expect(screen.getByRole("combobox")).toBeEnabled()
          );
          expect(harness.requests.at(-1)).toEqual({
            artifactId,
            targetProjectId: after?.id ?? null,
            expectedProjectId: before?.id ?? null,
            includeDownstream: false,
            surface,
          });
        }
        harness.dispose();
      }
    );

    it.each([false, true])(
      "retains the filed project after a failed clear, injected client: %s",
      async (injected) => {
        const harness = mount(name, injected, true, projectA);
        const user = userEvent.setup();
        const trigger = await screen.findByRole("combobox", {
          name: `Project: ${projectA.name}`,
        });
        await user.click(trigger);
        await user.click(
          await screen.findByRole("option", { name: "Clear selection" })
        );
        await waitFor(() => expect(trigger).toBeDisabled());
        await act(async () => harness.completeMove());
        await waitFor(() => expect(trigger).toBeEnabled());
        expect(trigger).toHaveAccessibleName(`Project: ${projectA.name}`);
        expect(harness.read).toHaveBeenCalledTimes(1);
        expect(harness.requests).toEqual([
          {
            artifactId,
            targetProjectId: null,
            expectedProjectId: projectA.id,
            includeDownstream: false,
            surface,
          },
        ]);
        harness.dispose();
      }
    );
  }
);

function mount(
  name: (typeof surfaces)[number]["name"],
  injected: boolean,
  fail = false,
  initial: typeof projectA | null = null
) {
  let project = initial;
  let releaseMove: () => void = () => undefined;
  let releaseRead: () => void = () => undefined;
  const requests: unknown[] = [];
  const queryClient = injected ? createTestQueryClient() : undefined;
  const read = vi.fn(async () => {
    if (requests.length > 0) {
      await new Promise<void>((resolve) => {
        releaseRead = resolve;
      });
    }
    return wireRow({
      artifactId,
      projectId: project?.id ?? null,
      projectName: project?.name ?? null,
    });
  });
  const apiRoutes: FixtureRoute[] = [
    { method: "GET", path: "/projects", respond: () => [projectA, projectB] },
    {
      method: "POST",
      path: "/artifact-links/batch-move",
      status: fail ? 409 : 200,
      respond: async ({ body }) => {
        requests.push(body);
        await new Promise<void>((resolve) => {
          releaseMove = resolve;
        });
        if (!fail) {
          const { targetProjectId } = moveSchema.parse(body);
          project =
            [projectA, projectB].find(
              (candidate) => candidate.id === targetProjectId
            ) ?? null;
        }
        return {
          movedArtifacts: [{ id: artifactId, type: ArtifactType.Branch }],
        };
      },
    },
  ];
  function ReadSurface() {
    const query = useQuery(
      {
        queryKey: [...branchRowQueryKeys.details, artifactId],
        queryFn: read,
        staleTime: Number.POSITIVE_INFINITY,
      },
      queryClient
    );
    if (!query.data) {
      return null;
    }
    if (name === "grid") {
      return <BranchesTable approved items={[adaptBranchRow(query.data)]} />;
    }
    const [row] = branchProjectRow(
      makeDetail({
        artifactId,
        projectId: query.data.projectId,
        projectName: query.data.projectName,
      })
    );
    if (row.value.kind !== "self-saving") {
      throw new Error("Expected editable Project row");
    }
    return row.value.render(true);
  }
  const view = render(
    <AppCoreStoryProviders apiRoutes={apiRoutes}>
      <BranchesDataSourceProvider
        dataSource={inertBranchesDataSource()}
        queryClient={queryClient}
      >
        <ReadSurface />
      </BranchesDataSourceProvider>
    </AppCoreStoryProviders>
  );
  return {
    read,
    requests,
    completeMove: () => releaseMove(),
    completeRead: () => releaseRead(),
    dispose: () => {
      view.unmount();
      queryClient?.clear();
    },
  };
}
