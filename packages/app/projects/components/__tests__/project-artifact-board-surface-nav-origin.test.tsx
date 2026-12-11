import { IssueStatus } from "@repo/api/src/types/document";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { ProjectNavOriginProvider } from "@repo/app/projects/hooks/use-project-nav-origin";
import { projectNavOriginFromSearch } from "@repo/app/shared/lib/nav-project-origin";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectArtifactBoardSurface } from "../project-artifact-board-surface";
import {
  boardData,
  boardView,
  PROJECT_ID,
} from "./support/project-artifact-board-surface-fixtures";
import { boardSurfaceMocks } from "./support/project-artifact-board-surface-mocks";

const mocks = boardSurfaceMocks;

vi.mock("@repo/app/projects/hooks/use-project-artifact-board-page", async () =>
  (
    await import("./support/project-artifact-board-surface-mocks")
  ).boardPageHookModule()
);

vi.mock("@repo/app/projects/hooks/use-artifact-placement", async () =>
  (
    await import("./support/project-artifact-board-surface-mocks")
  ).placementHookModule()
);

vi.mock("@repo/app/shared/api/use-api-client-optional", async () =>
  (
    await import("./support/project-artifact-board-surface-mocks")
  ).apiClientOptionalModule()
);

vi.mock(
  "@repo/app/projects/hooks/use-project-artifact-board-analytics",
  async () =>
    (
      await import("./support/project-artifact-board-surface-mocks")
    ).boardAnalyticsModule()
);

vi.mock(
  "@repo/app/projects/hooks/use-project-artifact-list-metadata",
  async () =>
    (
      await import("./support/project-artifact-board-surface-mocks")
    ).listMetadataModule()
);

vi.mock("@repo/app/projects/hooks/use-projects", async () =>
  (
    await import("./support/project-artifact-board-surface-mocks")
  ).projectsHookModule()
);

vi.mock("@repo/navigation/use-navigation", async () =>
  (
    await import("./support/project-artifact-board-surface-mocks")
  ).navigationModule()
);

vi.mock("@repo/navigation/use-org-path", async () =>
  (
    await import("./support/project-artifact-board-surface-mocks")
  ).orgPathModule()
);

const TEAM_ID = "team-1";

describe("Project Artifact Board card navigation origin", () => {
  beforeEach(() => {
    mocks.navigate.mockReset();
    mocks.boardQuery.data = boardData(IssueStatus.Todo);
    mocks.boardQuery.error = null;
    mocks.boardQuery.isLoading = false;
    mocks.boardQuery.isLoadingError = false;
    mocks.boardQuery.isSuccess = true;
    mocks.boardQuery.hasNextPage = false;
    mocks.boardQuery.isFetchingNextPage = false;
    mocks.boardQuery.isFetchNextPageError = false;
    mocks.boardQuery.fetchNextPage.mockReset();
    mocks.boardPageArgs = [];
  });

  it("opens a card with the origin project on the destination URL", () => {
    const card = boardData(IssueStatus.Todo).lanes[0]!.cards[0]!;
    render(
      <ProjectNavOriginProvider projectId={PROJECT_ID} teamId={TEAM_ID}>
        <ProjectArtifactBoardSurface
          boardView={boardView}
          editHandlers={{ onUpdateStatus: vi.fn() }}
          groupBy={GroupByMode.Status}
          project={{ id: PROJECT_ID, name: "Apollo" }}
          projectId={PROJECT_ID}
          teamId={TEAM_ID}
        />
      </ProjectNavOriginProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: card.artifact.name }));

    expect(mocks.navigate).toHaveBeenCalledTimes(1);
    const opened = new URL(
      String(mocks.navigate.mock.calls[0]![0]),
      "https://example.test"
    );
    expect(projectNavOriginFromSearch(opened.searchParams)).toEqual({
      teamId: TEAM_ID,
      projectId: PROJECT_ID,
    });
  });
});
