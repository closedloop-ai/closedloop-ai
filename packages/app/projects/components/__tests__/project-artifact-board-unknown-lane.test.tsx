import {
  ARTIFACT_STATUS_ROOT,
  DISPLAYED_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import {
  ARTIFACT_STATUS_DISPLAY_LABELS,
  ARTIFACT_STATUS_UNKNOWN_LABEL,
} from "@repo/api/src/types/artifact-status-display";
import { IssueStatus } from "@repo/api/src/types/document";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectArtifactBoardField } from "../project-artifact-board";
import { ProjectArtifactBoardSurface } from "../project-artifact-board-surface";
import {
  ARTIFACT_ID,
  boardData,
  boardView,
  PROJECT_ID,
} from "./support/project-artifact-board-surface-fixtures";
import { boardSurfaceMocks } from "./support/project-artifact-board-surface-mocks";

const UNRECOGNIZED_STORED_STATUS = "NOT_A_STATUS";
const UNKNOWN_CARD_ID = "00000000-0000-4000-8000-000000000009";
const UNKNOWN_LANE_COUNT = 3;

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

function boardWithUnknownCard() {
  const data = boardData(IssueStatus.Todo);
  const recognized = data.lanes[0]!.cards[0]!;
  const unknown = {
    ...recognized,
    artifact: {
      ...recognized.artifact,
      id: UNKNOWN_CARD_ID,
      name: "Unrecognized status card",
      slug: "ISS-999",
      status: UNRECOGNIZED_STORED_STATUS,
    },
  };
  data.lanes.push({
    cards: [unknown],
    complete: true,
    count: UNKNOWN_LANE_COUNT,
    id: UNRECOGNIZED_STORED_STATUS,
    label: UNRECOGNIZED_STORED_STATUS,
  });
  data.rootIds = [recognized.artifact.id, UNKNOWN_CARD_ID];
  return data;
}

function renderBoard() {
  return render(
    <ProjectArtifactBoardSurface
      boardView={{
        ...boardView,
        arrangement: {
          ...boardView.arrangement,
          cardFieldIds: [ProjectArtifactBoardField.Status],
        },
      }}
      editHandlers={{ onUpdateStatus: vi.fn() }}
      groupBy={GroupByMode.Status}
      project={{ id: PROJECT_ID, name: "Apollo" }}
      projectId={PROJECT_ID}
      teamId="team-1"
    />
  );
}

function laneIds() {
  return [...document.querySelectorAll("[data-artifact-board-lane]")].map(
    (lane) => lane.getAttribute("data-artifact-board-lane")
  );
}

function lane(id: string) {
  const element = document.querySelector<HTMLElement>(
    `[data-artifact-board-lane="${id}"]`
  );
  if (!element) {
    throw new Error(`Expected the ${id} lane`);
  }
  return element;
}

describe("status-grouped project board Unknown lane (ISS-13522)", () => {
  beforeEach(() => {
    mocks.boardQuery.data = undefined;
    mocks.boardQuery.isSuccess = true;
    mocks.move.mutate.mockReset();
  });

  it("shows only the five root lanes while no card has an unrecognized status", () => {
    mocks.boardQuery.data = boardData(IssueStatus.Todo);

    renderBoard();

    expect(laneIds()).toEqual(Object.values(ARTIFACT_STATUS_ROOT));
  });

  it("adds an Unknown lane after the root lanes while a card has an unrecognized status", () => {
    mocks.boardQuery.data = boardWithUnknownCard();

    renderBoard();

    expect(laneIds()).toEqual([
      ...Object.values(ARTIFACT_STATUS_ROOT),
      DISPLAYED_ARTIFACT_STATUS.Unknown,
    ]);
    const unknownLane = lane(DISPLAYED_ARTIFACT_STATUS.Unknown);
    expect(
      unknownLane.querySelector(
        `[data-artifact-board-card="${UNKNOWN_CARD_ID}"]`
      )
    ).not.toBeNull();
    expect(
      screen.getByRole("group", { name: ARTIFACT_STATUS_UNKNOWN_LABEL })
    ).toBe(unknownLane);
    expect(
      lane(ARTIFACT_STATUS_ROOT.Todo).querySelector(
        `[data-artifact-board-card="${ARTIFACT_ID}"]`
      )
    ).not.toBeNull();
  });

  it("counts the Unknown lane from the server's lane count", () => {
    mocks.boardQuery.data = boardWithUnknownCard();

    renderBoard();

    expect(
      within(lane(DISPLAYED_ARTIFACT_STATUS.Unknown)).getByText(
        String(UNKNOWN_LANE_COUNT)
      )
    ).toBeInTheDocument();
  });

  it("shows the card's status field as Unknown", () => {
    mocks.boardQuery.data = boardWithUnknownCard();

    renderBoard();

    const field = lane(DISPLAYED_ARTIFACT_STATUS.Unknown).querySelector(
      '[data-artifact-board-field="status"]'
    );
    expect(field).toHaveTextContent(ARTIFACT_STATUS_UNKNOWN_LABEL);
  });

  it("cannot drag an Unknown card out, while a recognized card stays draggable", () => {
    mocks.boardQuery.data = boardWithUnknownCard();

    renderBoard();

    const dragSource = (cardId: string) =>
      document.querySelector(`[data-artifact-board-drag-source="${cardId}"]`);
    expect(dragSource(UNKNOWN_CARD_ID)).toHaveAttribute(
      "data-artifact-board-drag-disabled"
    );
    expect(dragSource(ARTIFACT_ID)).not.toHaveAttribute(
      "data-artifact-board-drag-disabled"
    );
  });

  it("refuses a move into the Unknown lane, while a root lane move goes through", async () => {
    mocks.boardQuery.data = boardWithUnknownCard();
    const user = userEvent.setup();
    renderBoard();
    await user.click(
      screen.getByRole("button", { name: "Actions for Ship Artifact Board" })
    );
    const moveTo = (label: string) =>
      screen.findByRole("menuitem", {
        name: (name) => name.startsWith(`Move to ${label}`),
      });

    const intoUnknown = await moveTo(ARTIFACT_STATUS_UNKNOWN_LABEL);
    expect(intoUnknown).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(intoUnknown);
    expect(mocks.move.mutate).not.toHaveBeenCalled();

    const intoInReview = await moveTo(
      ARTIFACT_STATUS_DISPLAY_LABELS[ARTIFACT_STATUS_ROOT.InReview]
    );
    expect(intoInReview).not.toHaveAttribute("aria-disabled", "true");
    await user.click(intoInReview);
    expect(mocks.move.mutate).toHaveBeenCalledTimes(1);
  });

  it("shows the Unknown lane with the server count when no unknown card is loaded yet", () => {
    const data = boardData(IssueStatus.Todo);
    data.lanes.push({
      cards: [],
      complete: false,
      count: UNKNOWN_LANE_COUNT,
      id: UNRECOGNIZED_STORED_STATUS,
      label: UNRECOGNIZED_STORED_STATUS,
    });
    mocks.boardQuery.data = data;

    renderBoard();

    expect(laneIds()).toEqual([
      ...Object.values(ARTIFACT_STATUS_ROOT),
      DISPLAYED_ARTIFACT_STATUS.Unknown,
    ]);
    expect(
      within(lane(DISPLAYED_ARTIFACT_STATUS.Unknown)).getByText(
        String(UNKNOWN_LANE_COUNT)
      )
    ).toBeInTheDocument();
  });

  it("shows no Unknown lane when the server counts none and none is loaded", () => {
    const data = boardData(IssueStatus.Todo);
    data.lanes.push({
      cards: [],
      complete: true,
      count: 0,
      id: UNRECOGNIZED_STORED_STATUS,
      label: UNRECOGNIZED_STORED_STATUS,
    });
    mocks.boardQuery.data = data;

    renderBoard();

    expect(laneIds()).toEqual(Object.values(ARTIFACT_STATUS_ROOT));
  });
});
