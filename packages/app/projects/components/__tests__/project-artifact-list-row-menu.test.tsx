import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { IssueCreationDialogProps } from "../../../issues/components/issue-creation/issue-creation-dialog";
import {
  firstId,
  mountProjectArtifactList,
  projectArtifactListMocks,
  projectId,
  resetProjectArtifactListMocks,
} from "./support/project-artifact-list-live-harness";

const { composer } = vi.hoisted(() => ({
  composer: vi.fn<(props: IssueCreationDialogProps) => null>(() => null),
}));

vi.mock(
  "../../../issues/components/issue-creation/issue-creation-dialog",
  () => ({
    IssueCreationDialog: composer,
  })
);

beforeEach(() => {
  resetProjectArtifactListMocks();
  composer.mockClear();
});

it("opens the Issue composer with the selected Project Details row as the parent", () => {
  projectArtifactListMocks().realView = true;
  mountProjectArtifactList("group=none");
  const row = document.querySelector(`[data-grid-row-id="${firstId}"]`);
  if (!row) {
    throw new Error("Missing the Project Details issue row");
  }
  fireEvent.contextMenu(row);
  fireEvent.click(screen.getByRole("menuitem", { name: "Add sub-issue" }));
  expect(composer.mock.lastCall?.[0]).toMatchObject({
    initialDraft: { projectId },
    open: true,
    parentIssue: { id: firstId },
  });
});
