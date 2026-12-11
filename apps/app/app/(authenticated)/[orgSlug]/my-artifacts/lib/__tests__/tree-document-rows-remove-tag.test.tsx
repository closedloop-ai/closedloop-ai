import type { Artifact } from "@repo/api/src/types/artifact";
import {
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import { IssueStatus } from "@repo/api/src/types/document";
import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import { TagColor, type TagSummary } from "@repo/api/src/types/tag";
import { DocumentsSelectionBar } from "@repo/app/documents/components/table/documents-selection-bar";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { BULK_REMOVE_TAG_ACTION_LABEL } from "@repo/app/tags/lib/bulk-tag-labels";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { treeDocumentRows } from "../tree-document-rows";

const [ALPHA, BETA, GAMMA]: TagSummary[] = [
  { id: "tag-alpha", name: "Alpha", color: TagColor.Green },
  { id: "tag-beta", name: "Beta", color: TagColor.Red },
  { id: "tag-gamma", name: "Gamma", color: TagColor.Violet },
];
const CATALOG = [ALPHA, BETA, GAMMA];
const SELECTED_IDS = ["root", "child"];

afterEach(cleanup);

describe.each([false, true])(
  "DocumentsSelectionBar Remove Tag over assigned-tree rows (ISS-14340), rail=%s",
  (rail) => {
    it("lists the union of the selected rows' tags when the tree carries them", async () => {
      renderAllTabSelection(rail, {
        root: [ALPHA],
        child: [GAMMA],
        unselected: [BETA],
      });
      expect(await openRemoveTagOptions()).toEqual([ALPHA.name, GAMMA.name]);
    });

    it("keeps the full catalog when the tree predates the field", async () => {
      renderAllTabSelection(rail, {});
      expect(await openRemoveTagOptions()).toEqual(
        CATALOG.map((tag) => tag.name)
      );
    });
  }
);

function assignedTree(
  tagsById: Partial<Record<string, TagSummary[]>>
): ProjectTreeResponse {
  const node = (id: string): Artifact => ({
    assignee: null,
    assigneeId: null,
    createdAt: new Date("2026-11-17T00:00:00.000Z"),
    createdById: null,
    dueDate: null,
    externalUrl: null,
    id,
    name: `artifact ${id}`,
    organizationId: "org-1",
    priority: null,
    projectId: null,
    slug: `ISS-${id}`,
    sortOrder: null,
    status: IssueStatus.Todo,
    subtype: ArtifactSubtype.Feature,
    type: ArtifactType.Document,
    updatedAt: new Date("2026-11-17T00:00:00.000Z"),
    ...(tagsById[id] === undefined ? {} : { tags: tagsById[id] }),
  });
  return {
    externalParents: [],
    nodes: [
      {
        root: node("root"),
        children: [
          {
            ...node("child"),
            depth: 1,
            linkType: LinkType.Produces,
            parentId: "root",
          },
        ],
      },
      { root: node("unselected"), children: [] },
    ],
  };
}

function renderAllTabSelection(
  rail: boolean,
  tagsById: Partial<Record<string, TagSummary[]>>
) {
  const rows = treeDocumentRows(assignedTree(tagsById), new Map());
  render(
    <AppCoreStoryProviders
      apiRoutes={[{ method: "GET", path: "/tags", respond: () => CATALOG }]}
      enabledFlags={rail ? [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY] : []}
    >
      <TooltipProvider>
        <DocumentsSelectionBar
          canBulkDelete={false}
          canBulkMove={false}
          canMerge={false}
          canUseDocumentActions
          onBulkDelete={vi.fn()}
          onBulkMove={vi.fn()}
          onClear={vi.fn()}
          onMerge={vi.fn()}
          onRetain={vi.fn()}
          selectedIds={SELECTED_IDS}
          selectedRows={rows.filter((row) => SELECTED_IDS.includes(row.id))}
        />
      </TooltipProvider>
    </AppCoreStoryProviders>
  );
}

async function openRemoveTagOptions() {
  const user = userEvent.setup();
  await user.click(
    screen.getByRole("button", { name: BULK_REMOVE_TAG_ACTION_LABEL })
  );
  const picker = await screen.findByRole("dialog");
  await within(picker).findByRole("button", { name: ALPHA.name });
  return within(picker)
    .getAllByRole("button")
    .map((option) => option.textContent);
}
