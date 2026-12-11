import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  CollaboratorArtifactType,
  unavailableArtifactCollaborators,
} from "@repo/api/src/types/artifact-collaborators";
import {
  ArtifactRowFieldEdit,
  BRANCH_ROW_FIELD_EDIT,
  BranchPatchField,
} from "@repo/api/src/types/artifact-row-field-edit";
import { encodeBranchId } from "@repo/api/src/types/branch";
import { Priority } from "@repo/api/src/types/common";
import { ArtifactTagAvailability, TagColor } from "@repo/api/src/types/tag";
import { projectKeys } from "@repo/app/projects/hooks/project-keys";
import { projectTreeKeys } from "@repo/app/projects/hooks/project-tree-keys";
import {
  DetailsAvailability,
  DetailsFieldId,
  forViewer,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import { isDetailsFieldDrawn } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-sections";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRequestContext } from "@repo/app/shared/storybook/fixture-fetch";
import { createTestQueryClient } from "@repo/app/shared/test-utils";
import { PRIORITY_LABELS } from "@repo/design-system/lib/priority-order";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BranchesDataSourceProvider } from "../../data-source/provider";
import { branchRowQueryKeys } from "../../hooks/branch-query-keys";
import { branchShellDetailsConfig } from "../branch-shell-details";
import {
  branchPriorityRow,
  branchProjectRow,
  branchTagsRow,
} from "../branch-shell-details-write-rows";
import { populatedDetail } from "../branch-story-metric-fixtures";
import { inertBranchesDataSource } from "./branch-detail-page.fixtures";

const TAG = { color: TagColor.Red, id: "tag-1", name: "platform" };
const MANY_TAGS = ["platform", "infra", "billing", "mobile", "growth"].map(
  (name, index) => ({ color: TagColor.Red, id: `tag-${index}`, name })
);
const OVERFLOW_CHIP_PATTERN = /^\+\d+$/;

function detail(overrides: Partial<ReturnType<typeof populatedDetail>> = {}) {
  return { ...populatedDetail(), ...overrides };
}

describe("branchPriorityRow", () => {
  it("omits the row when the producer served no priority", () => {
    expect(branchPriorityRow(detail({ priority: undefined }))).toEqual([]);
  });

  it("draws a row for a branch that genuinely has none, so one can be set", () => {
    const [row] = branchPriorityRow(detail({ priority: null }));

    expect(row?.id).toBe(DetailsFieldId.Priority);
    expect(row?.edit.mode).toBe("self-saving");
    expect(row?.value).toMatchObject({ kind: "self-saving", empty: false });
  });

  it("offers no control where no data source can write", () => {
    const [row] = branchPriorityRow(detail({ priority: Priority.High }));
    if (row?.value.kind !== "self-saving") {
      throw new Error("expected a self-saving row");
    }

    render(row.value.render(true));

    expect(screen.getByText(PRIORITY_LABELS.HIGH)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("branchTagsRow", () => {
  it("omits the row when the tag relation was never loaded", () => {
    for (const unloaded of [
      detail({ tagAvailability: undefined, tags: undefined }),
      detail({
        tagAvailability: ArtifactTagAvailability.Unavailable,
        tags: [TAG],
      }),
    ]) {
      expect(branchTagsRow(unloaded)).toEqual([]);
    }
  });

  it("draws a self-saving row for a loaded relation, empty or not", () => {
    for (const [tags, empty] of [
      [[], true],
      [[TAG], false],
    ] as const) {
      const [row] = branchTagsRow(
        detail({
          tagAvailability: ArtifactTagAvailability.Available,
          tagPermissions: { canApply: true, canRemove: true },
          tags: [...tags],
        })
      );

      expect(row?.id).toBe(DetailsFieldId.Tags);
      expect(row?.edit.mode).toBe("self-saving");
      expect(row?.value).toMatchObject({ kind: "self-saving", empty });
    }
  });

  it("names the picker after the branch and keys it on the artifact id", () => {
    const [row] = branchTagsRow(
      detail({
        artifactId: "artifact-br-1",
        branchName: "feat/details",
        tagAvailability: ArtifactTagAvailability.Available,
        tagPermissions: { canApply: true, canRemove: true },
        tags: [TAG],
      })
    );
    if (row?.value.kind !== "self-saving") {
      throw new Error("expected a self-saving row");
    }

    render(
      <AppCoreStoryProviders>{row.value.render(true)}</AppCoreStoryProviders>
    );

    expect(
      screen.getByRole("button", { name: "Edit tags for feat/details" })
    ).toBeInTheDocument();
  });

  it("offers no picker when the producer served no artifact id", () => {
    const [row] = branchTagsRow(
      detail({
        artifactId: undefined,
        branchName: "feat/details",
        id: encodeBranchId({
          branchName: "feat/details",
          repoFullName: "owner/repo",
        }),
        tagAvailability: ArtifactTagAvailability.Available,
        tagPermissions: { canApply: true, canRemove: true },
        tags: [TAG],
      })
    );
    if (row?.value.kind !== "self-saving") {
      throw new Error("expected a self-saving row");
    }

    render(
      <AppCoreStoryProviders>{row.value.render(true)}</AppCoreStoryProviders>
    );

    expect(
      screen.queryByRole("button", { name: "Edit tags for feat/details" })
    ).toBeNull();
    expect(screen.getByText(TAG.name)).toBeInTheDocument();
  });

  it("shows every tag, with no overflow indicator", () => {
    const [row] = branchTagsRow(
      detail({
        artifactId: "artifact-br-1",
        tagAvailability: ArtifactTagAvailability.Available,
        tagPermissions: { canApply: true, canRemove: true },
        tags: MANY_TAGS,
      })
    );
    if (row?.value.kind !== "self-saving") {
      throw new Error("expected a self-saving row");
    }

    render(
      <AppCoreStoryProviders>{row.value.render(true)}</AppCoreStoryProviders>
    );

    for (const tag of MANY_TAGS) {
      expect(screen.getByText(tag.name)).toBeInTheDocument();
    }
    expect(screen.queryByText(OVERFLOW_CHIP_PATTERN)).toBeNull();
  });
});

const PROJECT_ARTIFACT_ID = "33333333-3333-4333-8333-333333333331";
const PROJECT_A = {
  id: "44444444-4444-4444-8444-444444444441",
  name: "Desktop MLP",
  slug: "PRO-1",
};
const PROJECT_B = {
  id: "44444444-4444-4444-8444-444444444442",
  name: "Branches",
  slug: "PRO-2",
};
const BRANCH_PATCH_FIELD_VALUES: string[] = Object.values(BranchPatchField);

const CLEAR_ITEM_NAME = "Clear selection";

function projectOption(name: string) {
  return screen.findByRole("option", { name: new RegExp(`^${name}`) });
}

function filedDetail(
  overrides: Partial<ReturnType<typeof populatedDetail>> = {}
) {
  return detail({
    artifactId: PROJECT_ARTIFACT_ID,
    projectId: PROJECT_A.id,
    projectName: PROJECT_A.name,
    ...overrides,
  });
}

function projectCell(
  detailInput: ReturnType<typeof populatedDetail>,
  editable: boolean
) {
  const [row] = branchProjectRow(detailInput);
  if (row?.value.kind !== "self-saving") {
    throw new Error("expected a self-saving row");
  }
  return row.value.render(editable);
}

function projectRoutes(received: { path: string; body: unknown }[]) {
  return [
    {
      method: "GET" as const,
      path: "/projects",
      respond: () => [PROJECT_A, PROJECT_B],
    },
    {
      method: "POST" as const,
      path: "/artifact-links/batch-move",
      respond: (context: FixtureRequestContext) => {
        received.push({ path: context.pathname, body: context.body });
        return {
          movedArtifacts: [
            { id: PROJECT_ARTIFACT_ID, type: ArtifactType.Branch },
          ],
        };
      },
    },
  ];
}

function heldMoveRoutes(
  received: { path: string; body: unknown }[],
  pending: Promise<void>
) {
  return projectRoutes(received).map((route) =>
    route.method === "POST"
      ? {
          ...route,
          respond: async (context: FixtureRequestContext) => {
            const body = route.respond(context);
            await pending;
            return body;
          },
        }
      : route
  );
}

describe("branchProjectRow", () => {
  it("omits the row when the producer served no project", () => {
    expect(populatedDetail().projectId).toBeUndefined();

    expect(branchProjectRow(detail({ projectId: undefined }))).toEqual([]);
  });

  it("draws a row for a branch filed into no project, so one can be set", () => {
    const [row] = branchProjectRow(detail({ projectId: null }));

    expect(row?.id).toBe(DetailsFieldId.Project);
    expect(row?.edit.mode).toBe("self-saving");
    expect(row?.value).toMatchObject({ kind: "self-saving", empty: false });
  });

  it("keeps an unfiled branch's row drawn for a viewer who cannot edit it", () => {
    const config = forViewer(
      branchShellDetailsConfig(
        { detail: detail({ projectId: null, projectName: null }) },
        unavailableArtifactCollaborators(CollaboratorArtifactType.Branch)
      ),
      DetailsAvailability.NoPermission
    );

    const drawn = config.core
      .filter(isDetailsFieldDrawn)
      .map((field) => field.id);

    expect(drawn).toContain(DetailsFieldId.Project);
  });

  it("is classified own_route, the registry's word for this write", () => {
    expect(BRANCH_ROW_FIELD_EDIT.projectId).toBe(ArtifactRowFieldEdit.OwnRoute);
    expect(BRANCH_PATCH_FIELD_VALUES).not.toContain(
      BRANCH_ROW_FIELD_EDIT.projectId
    );
  });

  it("asks for the project list when the picker opens, not on mount", async () => {
    const listed: string[] = [];
    render(
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "GET" as const,
            path: "/projects",
            respond: (context: FixtureRequestContext) => {
              listed.push(context.pathname);
              return [PROJECT_A, PROJECT_B];
            },
          },
        ]}
      >
        {projectCell(filedDetail(), true)}
      </AppCoreStoryProviders>
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(listed).toEqual([]);

    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));

    await waitFor(() => expect(listed).toEqual(["/projects"]));
  });

  it("files the branch through batch-move, this artifact alone", async () => {
    const received: { path: string; body: unknown }[] = [];
    render(
      <AppCoreStoryProviders apiRoutes={projectRoutes(received)}>
        {projectCell(filedDetail(), true)}
      </AppCoreStoryProviders>
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));
    await user.click(await projectOption(PROJECT_B.name));

    await waitFor(() => expect(received).toHaveLength(1));
    expect(received[0].path).toBe("/artifact-links/batch-move");
    expect(received[0].body).toEqual({
      artifactId: PROJECT_ARTIFACT_ID,
      targetProjectId: PROJECT_B.id,
      includeDownstream: false,
      expectedProjectId: PROJECT_A.id,
      surface: ArtifactStatusEditSurface.Detail,
    });
  });

  it("writes nothing when the shown project is re-picked", async () => {
    const received: { path: string; body: unknown }[] = [];
    render(
      <AppCoreStoryProviders apiRoutes={projectRoutes(received)}>
        {projectCell(filedDetail(), true)}
      </AppCoreStoryProviders>
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));
    await user.click(await projectOption(PROJECT_A.name));

    expect(received).toEqual([]);
  });

  it("clears the Branch project through the canonical nullable mover (ISS-12411)", async () => {
    const received: { path: string; body: unknown }[] = [];
    render(
      <AppCoreStoryProviders apiRoutes={projectRoutes(received)}>
        {projectCell(filedDetail(), true)}
      </AppCoreStoryProviders>
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));

    await user.click(
      await screen.findByRole("option", { name: CLEAR_ITEM_NAME })
    );
    await waitFor(() => expect(received).toHaveLength(1));
    expect(received[0].body).toEqual({
      artifactId: PROJECT_ARTIFACT_ID,
      targetProjectId: null,
      includeDownstream: false,
      expectedProjectId: PROJECT_A.id,
      surface: ArtifactStatusEditSurface.Detail,
    });
  });

  it("offers no picker to a viewer the host locked out", () => {
    render(
      <AppCoreStoryProviders apiRoutes={projectRoutes([])}>
        {projectCell(filedDetail(), false)}
      </AppCoreStoryProviders>
    );

    expect(screen.getByText(PROJECT_A.name)).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("offers no picker where there is no API port to write through", () => {
    render(projectCell(filedDetail(), true));

    expect(screen.getByText(PROJECT_A.name)).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("offers no picker when the producer served no artifact id", () => {
    render(
      <AppCoreStoryProviders apiRoutes={projectRoutes([])}>
        {projectCell(
          filedDetail({
            artifactId: undefined,
            id: encodeBranchId({
              branchName: "feat/details",
              repoFullName: "owner/repo",
            }),
          }),
          true
        )}
      </AppCoreStoryProviders>
    );

    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText(PROJECT_A.name)).toBeInTheDocument();
  });

  it("refreshes the Branch-owned client an injected source brings, not only the parent", async () => {
    const received: { path: string; body: unknown }[] = [];
    const branchClient = createTestQueryClient();
    const invalidated = vi.spyOn(branchClient, "invalidateQueries");
    render(
      <AppCoreStoryProviders apiRoutes={projectRoutes(received)}>
        <BranchesDataSourceProvider
          dataSource={inertBranchesDataSource()}
          queryClient={branchClient}
        >
          {projectCell(filedDetail(), true)}
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));
    await user.click(await projectOption(PROJECT_B.name));

    await waitFor(() => expect(received).toHaveLength(1));
    await waitFor(() => {
      for (const queryKey of INJECTED_CLIENT_FAMILY_KEYS) {
        expect(invalidated).toHaveBeenCalledWith({ queryKey });
      }
    });
    branchClient.clear();
  });

  it("still refreshes the injected client when the row unmounts mid-move", async () => {
    const received: { path: string; body: unknown }[] = [];
    let releaseMove: (() => void) | undefined;
    const movePending = new Promise<void>((resolve) => {
      releaseMove = resolve;
    });
    const branchClient = createTestQueryClient();
    const invalidated = vi.spyOn(branchClient, "invalidateQueries");
    const view = render(
      <AppCoreStoryProviders apiRoutes={heldMoveRoutes(received, movePending)}>
        <BranchesDataSourceProvider
          dataSource={inertBranchesDataSource()}
          queryClient={branchClient}
        >
          {projectCell(filedDetail(), true)}
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));
    await user.click(await projectOption(PROJECT_B.name));
    await waitFor(() => expect(received).toHaveLength(1));

    view.unmount();
    invalidated.mockClear();
    await act(async () => {
      releaseMove?.();
      await movePending;
    });

    await waitFor(() => {
      for (const queryKey of INJECTED_CLIENT_FAMILY_KEYS) {
        expect(invalidated).toHaveBeenCalledWith({ queryKey });
      }
    });
    branchClient.clear();
  });

  it("names the branch's project before the list has loaded", () => {
    render(
      <AppCoreStoryProviders apiRoutes={projectRoutes([])}>
        {projectCell(filedDetail(), true)}
      </AppCoreStoryProviders>
    );

    expect(
      screen.getByRole("combobox", { name: `Project: ${PROJECT_A.name}` })
    ).toBeInTheDocument();
  });
});

const INJECTED_CLIENT_FAMILY_KEYS = [
  branchRowQueryKeys.lists,
  branchRowQueryKeys.details,
  projectKeys.all,
  projectTreeKeys.all,
];

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
