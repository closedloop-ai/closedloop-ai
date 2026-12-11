import {
  ARTIFACT_STATUS_DETAIL,
  ARTIFACT_STATUS_ROOT,
} from "@repo/api/src/types/artifact-status";
import { IssueStatus } from "@repo/api/src/types/document";
import { HIERARCHY_EXPANDED_PARAM } from "@repo/app/shared/lib/hierarchy-expanded-param";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLaggingNavigation } from "../../../shared/test-fixtures/lagging-navigation";
import {
  artifact,
  childArtifact,
  currentProjectArtifactListView as currentView,
  firstId,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  secondId,
  tree,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();
const UI_TEST_TIMEOUT_MS = 30_000;
const FIRST_CHILD_ID = "88888888-8888-4888-8888-888888888888";
const SECOND_CHILD_ID = "99999999-9999-4999-8999-999999999999";
const FILTERED_QUERY = "group=none&statuses=todo";

const filteredTree = {
  ...tree,
  hierarchy: {
    contractVersion: 1,
    capabilities: {
      childPaging: false,
      exactPlacement: true,
      maxVisibleLevels: 4,
      mutationVersion: "version-from-rendered-tree",
    },
    diagnostics: [],
    diagnosticsComplete: true,
  },
  nodes: [
    {
      root: { ...artifact(firstId, "First"), status: IssueStatus.InProgress },
      children: [childArtifact(FIRST_CHILD_ID, "First child", firstId, 1)],
    },
    {
      root: { ...artifact(secondId, "Second"), status: IssueStatus.InProgress },
      children: [childArtifact(SECOND_CHILD_ID, "Second child", secondId, 1)],
    },
  ],
};

let landing: ReturnType<typeof setInterval> | undefined;

beforeEach(resetProjectArtifactListMocks);
afterEach(() => {
  clearInterval(landing);
  landing = undefined;
});

describe("Project Detail collapse of a filter-revealed parent", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  it("AC-2: a collapsed filter-revealed parent stays collapsed while the filter is active, and the other revealed parent stays open", async () => {
    const navigation = mountFiltered();
    expect(await screen.findAllByText("First child")).not.toHaveLength(0);
    expect(screen.getAllByText("Second child")).not.toHaveLength(0);

    await userEvent
      .setup()
      .click(
        within(rowOf("First")).getByRole("button", { name: "Collapse row" })
      );

    await waitFor(() =>
      expect(screen.queryAllByText("First child")).toHaveLength(0)
    );
    await waitFor(() =>
      expect(landedExpandedIds(navigation)).toEqual([secondId])
    );
    act(() => navigation.landReplaces());
    expect(screen.queryAllByText("First child")).toHaveLength(0);
    expect(screen.getAllByText("Second child")).not.toHaveLength(0);
    expect(
      within(rowOf("First")).getByRole("button", { name: "Expand row" })
    ).toBeInTheDocument();
    expect(currentView().controller.filters.statuses).toHaveLength(1);
    expect(navigation.replacedHrefs.length).toBeLessThan(10);
  });

  it("AC-2: changing the filter opens the collapsed path again", async () => {
    const navigation = mountFiltered();
    await screen.findAllByText("First child");
    await userEvent
      .setup()
      .click(
        within(rowOf("First")).getByRole("button", { name: "Collapse row" })
      );
    await waitFor(() =>
      expect(screen.queryAllByText("First child")).toHaveLength(0)
    );

    act(() => {
      const { filters, setFilters } = currentView().controller;
      setFilters({
        ...filters,
        statuses: [
          ...filters.statuses,
          ARTIFACT_STATUS_DETAIL.DocumentApproved,
        ],
      });
    });

    expect(await screen.findAllByText("First child")).not.toHaveLength(0);
    await waitFor(() =>
      expect(landedExpandedIds(navigation).sort()).toEqual(
        [firstId, secondId].sort()
      )
    );
    expect(navigation.replacedHrefs.length).toBeLessThan(10);
  });
});

describe("Project Detail reload on a filtered, collapsed URL", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  it.each([
    { expanded: [secondId], name: "one parent open", secondChildren: 1 },
    { expanded: [], name: "every parent collapsed", secondChildren: 0 },
  ])(
    "keeps the URL's expansion: $name",
    async ({ expanded, secondChildren }) => {
      const expansion = new URLSearchParams();
      if (expanded.length === 0) {
        expansion.append(HIERARCHY_EXPANDED_PARAM, "");
      }
      for (const id of expanded) {
        expansion.append(HIERARCHY_EXPANDED_PARAM, id);
      }
      const navigation = mountFiltered(`${FILTERED_QUERY}&${expansion}`);
      expect(await screen.findAllByText("First")).not.toHaveLength(0);
      act(() => navigation.landReplaces());

      expect(screen.queryAllByText("First child")).toHaveLength(0);
      expect(
        within(rowOf("First")).getByRole("button", { name: "Expand row" })
      ).toBeInTheDocument();
      expect(screen.queryAllByText("Second child").length > 0 ? 1 : 0).toBe(
        secondChildren
      );
      expect(
        navigation.replacedHrefs.some((href) =>
          new URLSearchParams(href.split("?")[1])
            .getAll(HIERARCHY_EXPANDED_PARAM)
            .includes(firstId)
        )
      ).toBe(false);
    }
  );
});

describe("Project Detail filter picked after loading a collapsed URL", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  it("opens the matching paths, since the URL's expansion predates the filter", async () => {
    const navigation = mountFiltered(`group=none&${HIERARCHY_EXPANDED_PARAM}=`);
    expect(await screen.findAllByText("First")).not.toHaveLength(0);
    act(() => navigation.landReplaces());
    expect(screen.queryAllByText("First child")).toHaveLength(0);

    act(() => {
      const { filters, setFilters } = currentView().controller;
      setFilters({ ...filters, statuses: [ARTIFACT_STATUS_ROOT.Todo] });
    });

    expect(await screen.findAllByText("First child")).not.toHaveLength(0);
    expect(screen.getAllByText("Second child")).not.toHaveLength(0);
  });
});

function mountFiltered(
  query = FILTERED_QUERY
): ReturnType<typeof createLaggingNavigation> {
  mocks.realView = true;
  let lagging: ReturnType<typeof createLaggingNavigation> | undefined;
  mount(query, filteredTree, "all", (initialPath) => {
    lagging = createLaggingNavigation(initialPath);
    return lagging;
  });
  if (!lagging) {
    throw new Error("The lagging navigation was not created");
  }
  const navigation = lagging;
  landing = setInterval(() => act(() => navigation.landReplaces()), 2);
  return navigation;
}

function rowOf(title: string): HTMLElement {
  const row = screen.getAllByText(title)[0]?.closest("[data-grid-row]");
  if (!(row instanceof HTMLElement)) {
    throw new Error(`no row for ${title}`);
  }
  return row;
}

function landedExpandedIds(
  navigation: ReturnType<typeof createLaggingNavigation>
): string[] {
  return new URLSearchParams(navigation.getCurrentHref().split("?")[1]).getAll(
    HIERARCHY_EXPANDED_PARAM
  );
}
