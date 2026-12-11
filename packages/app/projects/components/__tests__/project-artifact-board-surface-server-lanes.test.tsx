import { IssueStatus } from "@repo/api/src/types/document";
import {
  ProjectArtifactBoardGroup,
  type ProjectArtifactBoardLanePage,
} from "@repo/api/src/types/project-artifact-board-page";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { render, screen, within } from "@testing-library/react";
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

const ALICE_ID = "00000000-0000-4000-8000-0000000000a1";
const BOB_ID = "00000000-0000-4000-8000-0000000000b0";

describe("Project Artifact Board lanes the server counts", () => {
  beforeEach(() => {
    mocks.boardQuery.data = undefined;
    mocks.boardQuery.error = null;
    mocks.boardQuery.isLoading = false;
    mocks.boardQuery.isLoadingError = false;
    mocks.boardQuery.isSuccess = false;
    mocks.boardQuery.hasNextPage = false;
    mocks.boardQuery.isFetchingNextPage = false;
    mocks.boardQuery.isFetchNextPageError = false;
    mocks.boardQuery.fetchNextPage.mockReset();
    mocks.boardPageArgs = [];
  });

  it("an owner with a count and no loaded card has a column and a drop target", () => {
    const { card } = renderOwnerLanes();
    expect(
      screen.getByRole("group", { name: "Alice Adams" })
    ).toHaveTextContent(card.artifact.name);
    const bobLane = screen.getByRole("group", { name: "Bob Brown" });
    expect(bobLane.getAttribute("data-artifact-board-lane")).toBe(BOB_ID);
    expect(within(bobLane).queryByText(card.artifact.name)).toBeNull();
    expect(
      bobLane.querySelector(
        "[data-artifact-board-drop-target]:not([data-artifact-board-drop-disabled])"
      )
    ).not.toBeNull();
  });

  it("loads the next page, with no click, while a counted lane has none of its cards", () => {
    mocks.boardQuery.hasNextPage = true;
    renderOwnerLanes();

    expect(mocks.boardQuery.fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it("reads on page by page while the lane is still empty after a page lands", () => {
    mocks.boardQuery.hasNextPage = true;
    const { rerender } = renderOwnerLanes();
    expect(mocks.boardQuery.fetchNextPage).toHaveBeenCalledTimes(1);

    mocks.boardQuery.isFetchingNextPage = true;
    rerender(ownerLanesSurface());
    expect(mocks.boardQuery.fetchNextPage).toHaveBeenCalledTimes(1);

    mocks.boardQuery.isFetchingNextPage = false;
    rerender(ownerLanesSurface());
    expect(mocks.boardQuery.fetchNextPage).toHaveBeenCalledTimes(2);
  });

  it("asks for no page while one is already loading, and none once the board has no next page", () => {
    mocks.boardQuery.hasNextPage = true;
    mocks.boardQuery.isFetchingNextPage = true;
    const { rerender } = renderOwnerLanes();
    expect(mocks.boardQuery.fetchNextPage).not.toHaveBeenCalled();

    mocks.boardQuery.hasNextPage = false;
    mocks.boardQuery.isFetchingNextPage = false;
    rerender(ownerLanesSurface());
    expect(mocks.boardQuery.fetchNextPage).not.toHaveBeenCalled();
  });

  it("stops asking, and shows no loading rows, once a page has failed", () => {
    mocks.boardQuery.hasNextPage = true;
    mocks.boardQuery.isFetchNextPageError = true;
    renderOwnerLanes();

    expect(mocks.boardQuery.fetchNextPage).not.toHaveBeenCalled();
    expect(
      screen
        .getByRole("group", { name: "Bob Brown" })
        .querySelector('[aria-busy="true"]')
    ).toBeNull();
  });

  it("a counted lane with no loaded card shows its cards loading, not the empty-lane slot", () => {
    mocks.boardQuery.hasNextPage = true;
    renderOwnerLanes();
    const bobLane = screen.getByRole("group", { name: "Bob Brown" });
    expect(bobLane.querySelector('[aria-busy="true"]')).toHaveTextContent(
      "Loading..."
    );
    expect(
      bobLane.querySelector("[data-artifact-board-drop-target]")
    ).not.toHaveClass("border-dashed");
    expect(
      screen
        .getByRole("group", { name: "Alice Adams" })
        .querySelector('[aria-busy="true"]')
    ).toBeNull();
  });

  it("ISS-13822 AC-7 AC-9 a lane header shows its represented count, and an older read its root count", () => {
    renderOwnerLanes(43);
    const aliceLane = screen.getByRole("group", { name: "Alice Adams" });
    expect(within(aliceLane).getByText("43")).toBeInTheDocument();
    expect(within(aliceLane).queryByText("40")).toBeNull();
    const bobLane = screen.getByRole("group", { name: "Bob Brown" });
    expect(within(bobLane).getByText("1")).toBeInTheDocument();
  });

  it("ISS-13822 AC-8 a lane whose last card moved away loads no page and counts 0", () => {
    mocks.boardQuery.hasNextPage = true;
    renderOwnerLanes(undefined, { count: 0, representedCount: 3 });

    expect(mocks.boardQuery.fetchNextPage).not.toHaveBeenCalled();
    const bobLane = screen.getByRole("group", { name: "Bob Brown" });
    expect(bobLane.querySelector('[aria-busy="true"]')).toBeNull();
    expect(within(bobLane).getByText("0")).toBeInTheDocument();
  });
});

function renderOwnerLanes(
  aliceRepresentedCount?: number,
  bobLane: Partial<ProjectArtifactBoardLanePage> = {}
) {
  const data = boardData(IssueStatus.Todo);
  const card = data.lanes[0]!.cards[0]!;
  const aliceCard = {
    ...card,
    artifact: {
      ...card.artifact,
      assignee: {
        avatarUrl: null,
        email: "alice@example.com",
        firstName: "Alice",
        id: ALICE_ID,
        lastName: "Adams",
      },
      assigneeId: ALICE_ID,
    },
  };
  data.lanes = [
    {
      cards: [aliceCard],
      complete: false,
      count: 40,
      id: ALICE_ID,
      label: ALICE_ID,
      ...(aliceRepresentedCount === undefined
        ? {}
        : { representedCount: aliceRepresentedCount }),
    },
    {
      cards: [],
      complete: false,
      count: 1,
      id: BOB_ID,
      label: BOB_ID,
      ...bobLane,
    },
  ];
  mocks.boardQuery.data = data;
  mocks.boardQuery.isSuccess = true;
  return { card, rerender: render(ownerLanesSurface()).rerender };
}

function ownerLanesSurface() {
  return (
    <ProjectArtifactBoardSurface
      boardView={{
        ...boardView,
        arrangement: {
          ...boardView.arrangement,
          laneField: ProjectArtifactBoardGroup.Assignee,
        },
      }}
      editHandlers={{ teamMembers: [{ id: BOB_ID, name: "Bob Brown" }] }}
      groupBy={GroupByMode.Assignee}
      project={{ id: PROJECT_ID, name: "Apollo" }}
      projectId={PROJECT_ID}
      teamId="team-1"
    />
  );
}
