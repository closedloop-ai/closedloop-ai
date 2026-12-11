import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { LIST_LEAD_COLUMN_LABEL } from "../../../shared/components/list-lead-column-label";
import {
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
} from "./support/project-artifact-list-live-harness";

const RESIZE_COLUMN = /Resize .* column/;
const mocks = projectArtifactListMocks();

beforeEach(resetProjectArtifactListMocks);

function leadColumnHeaderText(): string | null {
  const headers = screen.getAllByRole("columnheader");
  const first = headers.find((header) =>
    within(header).queryByRole("button", { name: RESIZE_COLUMN })
  );
  return first?.textContent ?? null;
}

describe("Project Detail first column header (ISS-13043 AC-3, ISS-13017)", () => {
  it("reads the shared list label on the manual-ordering tree grid", async () => {
    mocks.realView = true;
    mount("group=none");

    await screen.findByTestId("project-hierarchy-host");
    expect(
      screen.getByRole("columnheader", { name: LIST_LEAD_COLUMN_LABEL })
    ).toBeInTheDocument();
  });

  it.each([["owner"], ["status"]])(
    "reads the shared list label on the portable shell grid grouped by %s",
    async (group) => {
      mocks.realView = true;
      mount(`group=${group}`);

      await waitFor(() =>
        expect(
          document.querySelectorAll("[data-grid-group-header]").length
        ).toBeGreaterThan(0)
      );
      expect(leadColumnHeaderText()).toContain(LIST_LEAD_COLUMN_LABEL);
    }
  );
});
