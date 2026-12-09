import { act, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  currentProjectArtifactListView as currentView,
  mountProjectArtifactList as mount,
  OWNER_CHIP,
  OWNER_ID,
  ownedTree,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();
const UI_TEST_TIMEOUT_MS = 30_000;
const ORGANIZATION_USER_ID = "66666666-6666-4666-8666-666666666666";

function ownerChipLabel() {
  return currentView().controller.filterController.activeChips.find(
    (chip) => chip.category === "assignee"
  )?.label;
}

beforeEach(resetProjectArtifactListMocks);

describe("ISS-15210 Project Details Owner chip across artifact-type tabs", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  it("keeps the owner's name on the chip and its remove control after switching from All Artifacts to a PRDs tab with no matching rows", () => {
    mocks.realView = true;
    const navigation = mount(`group=none&owners=${OWNER_ID}`, ownedTree, "all");
    expect(ownerChipLabel()).toBe(OWNER_CHIP);

    act(() => navigation.rerender("documents"));

    expect(currentView().controller.filters.owners).toEqual([OWNER_ID]);
    expect(currentView().controller.matchingArtifacts).toHaveLength(0);
    expect(ownerChipLabel()).toBe(OWNER_CHIP);
    expect(
      screen.getByRole("button", { name: `Remove ${OWNER_CHIP} filter` })
    ).toBeTruthy();
    expect(screen.queryByText(new RegExp(OWNER_ID))).toBeNull();
  });

  it("names an owner absent from every loaded row, as on a server-scoped tab read, from the organization's users", () => {
    mocks.organizationUsers = [
      {
        avatarUrl: null,
        email: "dana@example.com",
        firstName: "Dana",
        id: ORGANIZATION_USER_ID,
        lastName: "Diaz",
      },
    ];
    mount(`group=none&owners=${ORGANIZATION_USER_ID}`, ownedTree, "documents");

    expect(ownerChipLabel()).toBe("Owner: Dana Diaz");
  });
});
