import { IssueStatus } from "@repo/api/src/types/document";
import { ProjectArtifactBoardPageError } from "@repo/api/src/types/project-artifact-board-page";
import { Status } from "@repo/api/src/types/result";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { ApiError } from "@repo/app/shared/api/api-error";
import { render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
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

type SurfaceOptions = {
  customFieldGroup?: ComponentProps<
    typeof ProjectArtifactBoardSurface
  >["customFieldGroup"];
};

function surface(options: SurfaceOptions) {
  return (
    <ProjectArtifactBoardSurface
      boardView={boardView}
      customFieldGroup={options.customFieldGroup}
      editHandlers={{}}
      groupBy={GroupByMode.Status}
      project={{ id: PROJECT_ID, name: "Apollo" }}
      projectId={PROJECT_ID}
      teamId="team-1"
    />
  );
}

function renderSurface(options: SurfaceOptions = {}) {
  return render(surface(options));
}

const FIELD_ID = "00000000-0000-4000-8000-000000000071";
const OTHER_FIELD_ID = "00000000-0000-4000-8000-000000000072";

function laneGroup(fieldId: string) {
  return { fieldId, laneLabel: (laneId: string) => laneId };
}

function lastBoardRequest() {
  return mocks.boardPageArgs.at(-1)?.[2];
}

describe("Project Artifact Board custom-field lanes", () => {
  beforeEach(() => {
    mocks.boardQuery.data = undefined;
    mocks.boardQuery.error = null;
    mocks.boardQuery.isLoading = false;
    mocks.boardQuery.isLoadingError = false;
    mocks.boardQuery.isSuccess = false;
    mocks.boardPageArgs = [];
  });

  it("AC-5 (ISS-14150): lanes by a custom field as the board read returns them", () => {
    const data = boardData(IssueStatus.Todo);
    const first = data.lanes[0]!.cards[0]!;
    const second = {
      ...first,
      artifact: {
        ...first.artifact,
        id: "00000000-0000-4000-8000-000000000005",
        name: "No value root",
        slug: "ISS-725",
      },
    };
    data.lanes = [
      {
        cards: [first],
        complete: true,
        count: 1,
        id: "option-a",
        label: "option-a",
        representedCount: 4,
      },
      {
        cards: [second],
        complete: true,
        count: 1,
        id: "__empty__",
        label: "__empty__",
      },
    ];
    data.rootIds = [first.artifact.id, second.artifact.id];
    mocks.boardQuery.data = data;
    mocks.boardQuery.isSuccess = true;
    renderSurface({
      customFieldGroup: {
        fieldId: "00000000-0000-4000-8000-000000000071",
        laneLabel: (laneId) => (laneId === "option-a" ? "Alpha" : "No value"),
      },
    });
    expect(
      [...document.querySelectorAll("[data-artifact-board-lane]")].map((lane) =>
        lane.getAttribute("data-artifact-board-lane")
      )
    ).toEqual(["option-a", "__empty__"]);
    expect(screen.getByRole("group", { name: "Alpha" })).toHaveTextContent(
      first.artifact.name
    );
    expect(
      within(screen.getByRole("group", { name: "Alpha" })).getByText("4")
    ).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "No value" })).toHaveTextContent(
      "No value root"
    );
    expect(mocks.boardPageArgs.at(-1)?.[2]).toMatchObject({
      groupFieldId: "00000000-0000-4000-8000-000000000071",
    });
  });

  it("ISS-13822 AC-1 a Status lane header sums its raw lanes' represented counts", () => {
    const data = boardData(IssueStatus.Todo);
    const lane = data.lanes[0]!;
    data.lanes = [{ ...lane, count: 1, representedCount: 5 }];
    mocks.boardQuery.data = data;
    mocks.boardQuery.isSuccess = true;
    renderSurface();
    const rendered = screen
      .getByText(lane.cards[0]!.artifact.name)
      .closest<HTMLElement>("[data-artifact-board-lane]");
    if (!rendered) {
      throw new Error("Expected the card's lane");
    }
    expect(within(rendered).getByText("5")).toBeInTheDocument();
    expect(within(rendered).queryByText("1")).toBeNull();
  });

  it.each([false, true])(
    "AC-5 (ISS-14150): custom-field lanes offer no card move, as Issues writes no custom field on a drop (custom field: %s)",
    (custom) => {
      mocks.boardQuery.data = boardData(IssueStatus.Todo);
      mocks.boardQuery.isSuccess = true;
      renderSurface(
        custom
          ? {
              customFieldGroup: {
                fieldId: "00000000-0000-4000-8000-000000000071",
                laneLabel: (laneId) => laneId,
              },
            }
          : {}
      );
      const title = mocks.boardQuery.data?.lanes[0]?.cards[0]?.artifact.name;
      const actions = screen.queryByRole("button", {
        name: `Actions for ${title}`,
      });
      expect(actions === null).toBe(custom);
      const card = document.querySelector("[data-artifact-board-card]");
      expect(card).not.toBeNull();
      expect(
        Boolean(card?.closest('[data-artifact-board-drag-disabled="true"]'))
      ).toBe(custom);
    }
  );

  it("AC-5 (ISS-14150): a field the API did not apply renders Status lanes, named and movable as Status lanes", () => {
    mocks.boardQuery.data = {
      ...boardData(IssueStatus.Todo),
      appliedGroupFieldId: null,
    };
    mocks.boardQuery.isSuccess = true;
    renderSurface({ customFieldGroup: laneGroup(FIELD_ID) });
    const title = mocks.boardQuery.data.lanes[0]?.cards[0]?.artifact.name;
    expect(screen.getByRole("group", { name: "Todo" })).toHaveTextContent(
      String(title)
    );
    expect(screen.queryByRole("group", { name: IssueStatus.Todo })).toBeNull();
    expect(
      screen.getByRole("button", { name: `Actions for ${title}` })
    ).toBeInTheDocument();
    expect(
      document
        .querySelector("[data-artifact-board-card]")
        ?.closest('[data-artifact-board-drag-disabled="true"]')
    ).toBeNull();
  });

  it("AC-5 (ISS-14150): a field the API says it applied keeps its custom-field lanes", () => {
    mocks.boardQuery.data = {
      ...boardData(IssueStatus.Todo),
      appliedGroupFieldId: FIELD_ID,
    };
    mocks.boardQuery.isSuccess = true;
    renderSurface({
      customFieldGroup: {
        fieldId: FIELD_ID,
        laneLabel: () => "Alpha",
      },
    });
    expect(screen.getByRole("group", { name: "Alpha" })).toBeInTheDocument();
  });

  it("AC-5 (ISS-14150): an API that predates groupFieldId, answering the first page 400 with no code, falls back to Status lanes", () => {
    mocks.boardQuery.error = new ApiError("refused", Status.BadRequest);
    mocks.boardQuery.isLoadingError = true;
    renderSurface({ customFieldGroup: laneGroup(FIELD_ID) });
    expect(lastBoardRequest()).not.toHaveProperty("groupFieldId");
  });

  it.each([
    {
      name: "a server error",
      error: new ApiError("failed", 500),
      firstPage: true,
    },
    {
      name: "a 400 on a later page",
      error: new ApiError("refused", Status.BadRequest),
      firstPage: false,
    },
    {
      name: "a 400 naming a refused cursor",
      error: new ApiError(
        "refused",
        Status.BadRequest,
        ProjectArtifactBoardPageError.InvalidCursor
      ),
      firstPage: true,
    },
    {
      name: "a 400 naming a refused query, such as a filter",
      error: new ApiError(
        "refused",
        Status.BadRequest,
        ProjectArtifactBoardPageError.InvalidQuery
      ),
      firstPage: true,
    },
  ])(
    "AC-5 (ISS-14150): $name keeps the custom-field lanes request",
    ({ error, firstPage }) => {
      mocks.boardQuery.error = error;
      mocks.boardQuery.isLoadingError = firstPage;
      renderSurface({ customFieldGroup: laneGroup(FIELD_ID) });
      expect(lastBoardRequest()).toMatchObject({ groupFieldId: FIELD_ID });
    }
  );

  it("AC-5 (ISS-14150): a refused field does not hold the next field, or the same field chosen again, on Status lanes", () => {
    mocks.boardQuery.error = new ApiError("refused", Status.BadRequest);
    mocks.boardQuery.isLoadingError = true;
    const view = renderSurface({ customFieldGroup: laneGroup(FIELD_ID) });
    expect(lastBoardRequest()).not.toHaveProperty("groupFieldId");
    mocks.boardQuery.error = null;
    mocks.boardQuery.isLoadingError = false;
    view.rerender(surface({ customFieldGroup: laneGroup(OTHER_FIELD_ID) }));
    expect(lastBoardRequest()).toMatchObject({ groupFieldId: OTHER_FIELD_ID });
    view.rerender(surface({ customFieldGroup: laneGroup(FIELD_ID) }));
    expect(lastBoardRequest()).toMatchObject({ groupFieldId: FIELD_ID });
    mocks.boardQuery.error = new ApiError("refused", Status.BadRequest);
    mocks.boardQuery.isLoadingError = true;
    view.rerender(surface({ customFieldGroup: laneGroup(FIELD_ID) }));
    expect(lastBoardRequest()).not.toHaveProperty("groupFieldId");
    mocks.boardQuery.error = null;
    mocks.boardQuery.isLoadingError = false;
    view.rerender(surface({}));
    view.rerender(surface({ customFieldGroup: laneGroup(FIELD_ID) }));
    expect(lastBoardRequest()).toMatchObject({ groupFieldId: FIELD_ID });
  });
});
