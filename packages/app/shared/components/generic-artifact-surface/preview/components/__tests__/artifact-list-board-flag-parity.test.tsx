// @vitest-environment jsdom

import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { useGenericArtifactListController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-controller";
import { GenericArtifactListView } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells";
import { genericArtifacts } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PageUrlNavigation } from "../../../../../test-fixtures/page-url-navigation";
import {
  BOARD_VIEW,
  FIRST_ARTIFACT_TITLE,
  nthElement,
  renderShell,
  SHELL_FLOW_TIMEOUT_MS,
} from "./support/list-shell-harness";

const enabledFlags = vi.hoisted(() => new Set<string>());

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", async () => {
  const actual = await vi.importActual<
    typeof import("@repo/app/shared/feature-flags/use-feature-flag-enabled")
  >("@repo/app/shared/feature-flags/use-feature-flag-enabled");
  return {
    ...actual,
    useFeatureFlagEnabledOptional: (flag: string) => enabledFlags.has(flag),
  };
});

const ARTIFACT_BOARD_SELECTOR = "[data-artifact-board]";

function openBoard() {
  fireEvent.click(
    nthElement(screen.getAllByRole("radio", { name: BOARD_VIEW }), 0)
  );
}

beforeEach(() => {
  enabledFlags.clear();
});

describe("Issues and Documents shared Artifact Board", () => {
  it(
    "renders the shared Artifact Board",
    () => {
      renderShell();
      openBoard();

      expect(screen.getByText(FIRST_ARTIFACT_TITLE)).toBeTruthy();
      expect(document.querySelector(ARTIFACT_BOARD_SELECTOR)).not.toBeNull();
    },
    SHELL_FLOW_TIMEOUT_MS
  );

  it("loads a counted shared-board lane on mount only when the host opts in", () => {
    const onCellNearEnd = vi.fn();
    render(
      <PagedBoard
        empty
        loadBoardLanePagesOnMount
        onCellNearEnd={onCellNearEnd}
      />,
      { wrapper: PageUrlNavigation }
    );

    expect(onCellNearEnd).toHaveBeenCalledWith(
      JSON.stringify([ARTIFACT_STATUS_ROOT.Todo, "owner-1"])
    );
  });
});

function PagedBoard({
  empty = false,
  loadBoardLanePagesOnMount = false,
  onCellNearEnd,
}: {
  empty?: boolean;
  loadBoardLanePagesOnMount?: boolean;
  onCellNearEnd: (cellId: string) => void;
}) {
  const artifact = {
    ...genericArtifacts[0]!,
    id: "paged-document",
    owner: "Pascoe Birchall",
    ownerId: "owner-1",
  };
  const controller = useGenericArtifactListController({
    artifacts: empty ? [] : [artifact],
    defaultGroupBy: "status",
    onOpenArtifact: vi.fn(),
  });
  return (
    <GenericArtifactListView
      controller={{
        ...controller,
        displayedArtifacts: empty ? [] : [artifact],
        groupBy: "status",
        groupedArtifacts: [
          {
            count: 3,
            items: empty ? [] : [artifact],
            key: ARTIFACT_STATUS_ROOT.Todo,
            label: "Todo",
            subgroups: [
              {
                count: 3,
                items: empty ? [] : [artifact],
                key: "owner-1",
                label: "Pascoe Birchall",
              },
            ],
          },
        ],
        layout: "board",
        secondaryGroupBy: "owner",
      }}
      host={{ loadBoardLanePagesOnMount, onCellNearEnd }}
    />
  );
}
