import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  ADA,
  GRACE,
  makeProjectSummaryRow,
} from "../../__tests__/project-summary-row-fixtures";
import { ProjectFilterRouteParam } from "../../lib/project-filter-state";
import type { ProjectSummaryRow } from "../../lib/project-summary-row";
import { projectsRememberedViewHost } from "../../lib/projects-remembered-view";
import { ProjectList } from "../project-list";

const PROJECTS_PATH = "/test-org/teams/team-1/projects";
const UI_TEST_TIMEOUT_MS = 30_000;
const FILTER_INPUT = "Filter items";

const APOLLO = makeProjectSummaryRow({ id: "1", name: "Apollo", owner: ADA });
const BOREALIS = makeProjectSummaryRow({
  id: "2",
  name: "Borealis",
  owner: GRACE,
});

function mount(ownerRosterRows: readonly ProjectSummaryRow[] | null) {
  const params = new URLSearchParams();
  params.append(ProjectFilterRouteParam.Owners, ADA.id);
  const navigation = createMemoryNavigation({
    initialPath: `${PROJECTS_PATH}?${params.toString()}`,
  });
  render(
    <NavigationProvider adapter={navigation.adapter}>
      <ProjectList
        ownerRosterRows={ownerRosterRows}
        rememberedView={projectsRememberedViewHost("team-1", false)}
        rows={[BOREALIS]}
      />
    </NavigationProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
});

describe("Projects owner filter under a window", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  it("keeps an owner the window hides but the roster holds", async () => {
    mount([APOLLO, BOREALIS]);

    expect(await screen.findByLabelText(FILTER_INPUT)).toBeInTheDocument();
    expect(screen.queryByText(BOREALIS.name)).toBeNull();
  });

  it("prunes nothing while the roster is still loading", async () => {
    mount(null);

    expect(await screen.findByLabelText(FILTER_INPUT)).toBeInTheDocument();
    expect(screen.queryByText(BOREALIS.name)).toBeNull();
  });
});
