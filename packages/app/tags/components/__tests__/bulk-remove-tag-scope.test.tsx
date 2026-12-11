import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import { IssueStatus } from "@repo/api/src/types/document";
import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import {
  ArtifactTagAvailability,
  TagColor,
  type TagSummary,
} from "@repo/api/src/types/tag";
import type { TableBulkActionDescriptor } from "@repo/design-system/components/ui/table-bulk-actions";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionTableRowFixture } from "../../../agents/components/sessions/session-list-fixtures";
import { useSessionsBulkTagActions } from "../../../agents/components/sessions/use-sessions-bulk-tag-actions";
import { useBranchesBulkTagActions } from "../../../branches/components/use-branches-bulk-tag-actions";
import { BRANCH_SAMPLE_ROWS } from "../../../branches/lib/branch-sample-data";
import { ProjectRegisteredSelectionActions } from "../../../projects/components/project-registered-selection-actions";
import { projectArtifactListRow } from "../../../projects/lib/project-artifact-list-adapter";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { makeProject } from "../../../shared/test-fixtures/project";
import {
  BULK_REMOVE_TAG_ACTION_ID,
  BULK_REMOVE_TAG_ACTION_LABEL,
  BULK_TAG_ACTION_ID,
  BULK_TAG_ACTION_LABEL,
  BULK_TAG_EMPTY_LABEL,
} from "../../lib/bulk-tag-labels";

const [ALPHA, BETA, GAMMA]: TagSummary[] = [
  { id: "tag-alpha", name: "Alpha", color: TagColor.Green },
  { id: "tag-beta", name: "Beta", color: TagColor.Red },
  { id: "tag-gamma", name: "Gamma", color: TagColor.Violet },
];
const CATALOG = [ALPHA, BETA, GAMMA];
const CATALOG_NAMES = CATALOG.map((tag) => tag.name);
const ROW_TAGS = [[ALPHA], [GAMMA], [BETA]];
const SELECTED = [0, 1];

afterEach(cleanup);

type RowTags = (index: number) => TagSummary[] | undefined;

const differingTags: RowTags = (index) => ROW_TAGS[index];

const ListSurface = {
  Sessions: "sessions",
  Branches: "branches",
} as const;
type ListSurface = (typeof ListSurface)[keyof typeof ListSurface];

describe.each([
  [ListSurface.Sessions, "render"],
  [ListSurface.Sessions, "railRender"],
  [ListSurface.Branches, "render"],
  [ListSurface.Branches, "railRender"],
] as const)(
  "%s Remove Tag lists the selection's tags (ISS-14369), presentation=%s",
  (surface, presentation) => {
    it("lists the union of the selected rows' tags in catalog order, and no tag outside it", async () => {
      renderListPicker(surface, presentation, differingTags);
      expect(
        await openPickerOptions(BULK_REMOVE_TAG_ACTION_LABEL, ALPHA.name)
      ).toEqual([ALPHA.name, GAMMA.name]);
    });

    it("keeps the full catalog when a selected row's producer did not load its tags", async () => {
      renderListPicker(surface, presentation, (index) =>
        index === 0 ? undefined : ROW_TAGS[index]
      );
      expect(
        await openPickerOptions(BULK_REMOVE_TAG_ACTION_LABEL, ALPHA.name)
      ).toEqual(CATALOG_NAMES);
    });

    it("shows the picker's existing empty state when no selected row carries a tag", async () => {
      renderListPicker(surface, presentation, (index) =>
        SELECTED.includes(index) ? [] : ROW_TAGS[index]
      );
      const picker = await openEmptyRemovePicker();
      expect(within(picker).getByText(BULK_TAG_EMPTY_LABEL)).toBeVisible();
      expect(within(picker).queryAllByRole("button")).toEqual([]);
    });
  }
);

describe("Sessions Add Tag (ISS-14369)", () => {
  it("keeps Add Tag on the full catalog", async () => {
    renderListPicker(
      ListSurface.Sessions,
      "render",
      differingTags,
      BULK_TAG_ACTION_ID
    );
    expect(await openPickerOptions(BULK_TAG_ACTION_LABEL, ALPHA.name)).toEqual(
      CATALOG_NAMES
    );
  });
});

describe("Project Detail Remove Tag lists the selection's tags (ISS-14369)", () => {
  it("lists the union of the selected rows' tags in catalog order, and no tag outside it", async () => {
    renderProjectSelection(differingTags);
    expect(
      await openPickerOptions(BULK_REMOVE_TAG_ACTION_LABEL, ALPHA.name)
    ).toEqual([ALPHA.name, GAMMA.name]);
  });

  it("keeps Add Tag on the full catalog", async () => {
    renderProjectSelection(differingTags);
    expect(await openPickerOptions(BULK_TAG_ACTION_LABEL, ALPHA.name)).toEqual(
      CATALOG_NAMES
    );
  });

  it("keeps the full catalog when a selected artifact carries no tags field", async () => {
    renderProjectSelection((index) =>
      index === 0 ? undefined : ROW_TAGS[index]
    );
    expect(
      await openPickerOptions(BULK_REMOVE_TAG_ACTION_LABEL, ALPHA.name)
    ).toEqual(CATALOG_NAMES);
  });

  it("shows the picker's existing empty state when no selected row carries a tag", async () => {
    renderProjectSelection(() => []);
    const picker = await openEmptyRemovePicker();
    expect(within(picker).getByText(BULK_TAG_EMPTY_LABEL)).toBeVisible();
    expect(within(picker).queryAllByRole("button")).toEqual([]);
  });
});

function Providers({ children }: { children: ReactNode }) {
  return (
    <AppCoreStoryProviders
      apiRoutes={[{ method: "GET", path: "/tags", respond: () => CATALOG }]}
      enabledFlags={[ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY]}
    >
      <TooltipProvider>{children}</TooltipProvider>
    </AppCoreStoryProviders>
  );
}

function renderListPicker(
  surface: ListSurface,
  presentation: "render" | "railRender",
  tagsFor: RowTags,
  actionId: string = BULK_REMOVE_TAG_ACTION_ID
) {
  const rowIds =
    surface === ListSurface.Sessions
      ? SELECTED.map(sessionRowId)
      : SELECTED.map(branchRowId);
  render(
    <Providers>
      {surface === ListSurface.Sessions ? (
        <SessionsPicker
          actionId={actionId}
          presentation={presentation}
          rowIds={rowIds}
          tagsFor={tagsFor}
        />
      ) : (
        <BranchesPicker
          actionId={actionId}
          presentation={presentation}
          rowIds={rowIds}
          tagsFor={tagsFor}
        />
      )}
    </Providers>
  );
}

type PickerProps = {
  actionId: string;
  presentation: "render" | "railRender";
  rowIds: readonly string[];
  tagsFor: RowTags;
};

function SessionsPicker({ tagsFor, ...props }: PickerProps) {
  const actions = useSessionsBulkTagActions(
    ROW_TAGS.map((_, index) =>
      createSessionTableRowFixture({
        id: sessionRowId(index),
        ...loadedTags(tagsFor(index)),
        tagPermissions: { canApply: true, canRemove: true },
      })
    )
  );
  return <DescriptorPicker actions={actions} {...props} />;
}

function BranchesPicker({ tagsFor, ...props }: PickerProps) {
  const actions = useBranchesBulkTagActions(
    ROW_TAGS.map((_, index) => ({
      ...BRANCH_SAMPLE_ROWS[index],
      id: branchRowId(index),
      artifactId: `artifact-${index}`,
      tags: tagsFor(index) ?? [],
      tagAvailability: loadedTags(tagsFor(index)).tagAvailability,
      tagPermissions: { canApply: true, canRemove: true },
    }))
  );
  return <DescriptorPicker actions={actions} {...props} />;
}

function DescriptorPicker({
  actions,
  actionId,
  presentation,
  rowIds,
}: Omit<PickerProps, "tagsFor"> & {
  actions: readonly TableBulkActionDescriptor[];
}) {
  const action = actions.find((candidate) => candidate.id === actionId);
  return (
    <>
      {action?.[presentation]?.({
        rowIds,
        selection: { clear: vi.fn(), retain: vi.fn() },
        selectOption: vi.fn(),
      })}
    </>
  );
}

function renderProjectSelection(tagsFor: RowTags) {
  const project = makeProject({ id: "project-1" });
  const detailed: DetailedArtifact[] = ROW_TAGS.map((_, index) => ({
    id: `artifact-${index}`,
    organizationId: "org",
    projectId: project.id,
    type: ArtifactType.Document,
    subtype: ArtifactSubtype.Feature,
    name: `Issue ${index}`,
    slug: `ISS-${index}`,
    status: IssueStatus.Todo,
    priority: null,
    assigneeId: null,
    assignee: null,
    dueDate: null,
    externalUrl: null,
    sortOrder: 0,
    createdById: "user-1",
    createdAt: new Date("2026-11-17T12:00:00Z"),
    updatedAt: new Date("2026-11-17T12:00:00Z"),
    ...(tagsFor(index) === undefined ? {} : { tags: tagsFor(index) }),
  }));
  render(
    <Providers>
      <ProjectRegisteredSelectionActions
        artifactsById={new Map(detailed.map((row) => [row.id, row]))}
        favoriteIds={new Set()}
        favoritesLoaded
        onClear={vi.fn()}
        onRetain={vi.fn()}
        project={project}
        selectedRows={SELECTED.map((index) =>
          projectArtifactListRow(
            detailed[index],
            null,
            project.name,
            Date.parse("2026-11-17T12:00:00Z")
          )
        )}
        users={[]}
      />
    </Providers>
  );
}

function loadedTags(tags: TagSummary[] | undefined) {
  return tags === undefined
    ? { tagAvailability: ArtifactTagAvailability.Unavailable }
    : { tags, tagAvailability: ArtifactTagAvailability.Available };
}

function sessionRowId(index: number) {
  return `session-${index}`;
}

function branchRowId(index: number) {
  return `branch-${index}`;
}

async function openPickerOptions(label: string, firstOption: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: label }));
  const picker = await screen.findByRole("dialog");
  await within(picker).findByRole("button", { name: firstOption });
  return within(picker)
    .getAllByRole("button")
    .map((option) => option.textContent);
}

async function openEmptyRemovePicker() {
  const user = userEvent.setup();
  await user.click(
    screen.getByRole("button", { name: BULK_REMOVE_TAG_ACTION_LABEL })
  );
  const picker = await screen.findByRole("dialog");
  await within(picker).findByText(BULK_TAG_EMPTY_LABEL);
  return picker;
}
