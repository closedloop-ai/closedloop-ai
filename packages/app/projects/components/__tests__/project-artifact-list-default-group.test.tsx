import { act, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  currentProjectArtifactListView as currentView,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();

beforeEach(resetProjectArtifactListMocks);

describe("ProjectArtifactList default group when manual ordering resolves late (ISS-13007)", () => {
  it("keeps the toolbar mounted when a group replaces the hierarchy tree", async () => {
    mocks.realView = true;
    mount("");
    await screen.findByTestId("project-hierarchy-host");
    const groupTrigger = screen.getByRole("button", { name: GROUP_TRIGGER });

    act(() => currentView().controller.setGroupBy("status"));

    await waitFor(() =>
      expect(screen.queryByTestId("project-hierarchy-host")).toBeNull()
    );
    expect(groupTrigger).toBeInTheDocument();
    expect(groupTrigger).toHaveAccessibleName("Groups: 1");
  });
});

const GROUP_TRIGGER = /^Group$/;
