import { Priority } from "@repo/api/src/types/common";
import { priorityLabel } from "@repo/design-system/lib/priority-order";
import {
  createMemoryNavigation,
  type MemoryNavigation,
} from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openFilterFields } from "../../../shared/test-fixtures/toolbar-popover";
import {
  ADA,
  GRACE,
  makeProjectSummaryRow,
} from "../../__tests__/project-summary-row-fixtures";
import { ProjectFilterRouteParam } from "../../lib/project-filter-state";
import { projectsRememberedViewHost } from "../../lib/projects-remembered-view";
import { ProjectList } from "../project-list";

const PROJECTS_PATH = "/test-org/teams/team-1/projects";
const TEAM_ID = "team-1";
const OTHER_TEAM_ID = "team-2";
const UI_TEST_TIMEOUT_MS = 30_000;
const SAVED_AT = new Date("2026-11-01T12:00:00.000Z");
const EIGHT_DAYS_MS = 8 * 24 * 60 * 60 * 1000;
const HIGH_CHIP = `Priority: ${priorityLabel(Priority.High)}`;
const OWNER_CHIP = `Owner: ${ADA.name}`;
const REMOVE_PRIORITY_FILTER = /^Remove .*priority.* filter$/i;

const APOLLO = makeProjectSummaryRow({
  id: "1",
  name: "Apollo",
  owner: ADA,
  priority: Priority.High,
});
const BOREALIS = makeProjectSummaryRow({
  id: "2",
  name: "Borealis",
  owner: GRACE,
  priority: Priority.Low,
});
const ROWS = [APOLLO, BOREALIS];

function mount(href: string, teamId = TEAM_ID) {
  const navigation = createMemoryNavigation({ initialPath: href });
  const view = render(
    <NavigationProvider adapter={navigation.adapter}>
      <ProjectList
        rememberedView={projectsRememberedViewHost(teamId, false)}
        rows={ROWS}
      />
    </NavigationProvider>
  );
  return { navigation, view };
}

function currentParams(navigation: MemoryNavigation): URLSearchParams {
  return new URL(navigation.getCurrentHref(), "http://localhost").searchParams;
}

async function filterToHighPriority() {
  const user = userEvent.setup();
  await openFilterFields(user, "Filters");
  await user.click(await screen.findByRole("menuitem", { name: "Priority" }));
  await user.click(
    await screen.findByRole("menuitem", { name: priorityLabel(Priority.High) })
  );
  await user.keyboard("{Escape}{Escape}{Escape}");
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

function blockStorageWrites() {
  vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new DOMException("quota exceeded", "QuotaExceededError");
  });
}

describe("Projects collection live filters", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  it("restores an unsaved filter after a reload of the bare route", async () => {
    const first = mount(PROJECTS_PATH);
    await filterToHighPriority();
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();
    expect(screen.getByText(APOLLO.name)).toBeInTheDocument();
    expect(screen.queryByText(BOREALIS.name)).toBeNull();

    first.view.unmount();
    mount(PROJECTS_PATH);
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();
    expect(screen.getByText(APOLLO.name)).toBeInTheDocument();
    expect(screen.queryByText(BOREALIS.name)).toBeNull();
  });

  it("writes the filter into the URL, and a recipient opening it gets the same view", async () => {
    const sender = mount(PROJECTS_PATH);
    await filterToHighPriority();
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();
    const sharedHref = sender.navigation.getCurrentHref();
    expect(
      currentParams(sender.navigation).getAll(
        ProjectFilterRouteParam.Priorities
      )
    ).toEqual([Priority.High]);

    sender.view.unmount();
    localStorage.clear();
    mount(sharedHref);
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();
    expect(screen.getByText(APOLLO.name)).toBeInTheDocument();
    expect(screen.queryByText(BOREALIS.name)).toBeNull();
  });

  it("puts filters restored from storage back into the URL", async () => {
    const first = mount(PROJECTS_PATH);
    await filterToHighPriority();
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();

    first.view.unmount();
    const reloaded = mount(PROJECTS_PATH);
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();
    expect(
      currentParams(reloaded.navigation).getAll(
        ProjectFilterRouteParam.Priorities
      )
    ).toEqual([Priority.High]);
  });

  it("lets a shared link win over the reader's stored filters", async () => {
    const first = mount(PROJECTS_PATH);
    await filterToHighPriority();
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();

    first.view.unmount();
    mount(`${PROJECTS_PATH}?${ProjectFilterRouteParam.Owners}=${GRACE.id}`);
    expect(await screen.findByText(`Owner: ${GRACE.name}`)).toBeInTheDocument();
    expect(screen.queryByText(HIGH_CHIP)).toBeNull();
    expect(screen.getByText(BOREALIS.name)).toBeInTheDocument();
    expect(screen.queryByText(APOLLO.name)).toBeNull();
  });

  it("does not carry one team's filters to another team's Projects", async () => {
    const first = mount(PROJECTS_PATH);
    await filterToHighPriority();
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();

    first.view.unmount();
    mount("/test-org/teams/team-2/projects", OTHER_TEAM_ID);
    expect(await screen.findByText(BOREALIS.name)).toBeInTheDocument();
    expect(screen.getByText(APOLLO.name)).toBeInTheDocument();
    expect(screen.queryByText(HIGH_CHIP)).toBeNull();
  });

  it("drops a deleted owner from a link and still applies its other filters", async () => {
    const params = new URLSearchParams();
    params.append(ProjectFilterRouteParam.Owners, "u-deleted");
    params.append(ProjectFilterRouteParam.Owners, ADA.id);
    params.append(ProjectFilterRouteParam.Priorities, Priority.High);
    const opened = mount(`${PROJECTS_PATH}?${params.toString()}`);
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();
    expect(screen.getByText(OWNER_CHIP)).toBeInTheDocument();
    expect(screen.getByText(APOLLO.name)).toBeInTheDocument();
    expect(screen.queryByText(BOREALIS.name)).toBeNull();

    expect(
      currentParams(opened.navigation).getAll(ProjectFilterRouteParam.Owners)
    ).toEqual(["u-deleted", ADA.id]);
    await userEvent.click(screen.getByLabelText(REMOVE_PRIORITY_FILTER));
    expect(
      currentParams(opened.navigation).getAll(ProjectFilterRouteParam.Owners)
    ).toEqual([ADA.id]);
  });

  it("keeps the active chips on a link whose filters match nothing", async () => {
    const params = new URLSearchParams();
    params.append(ProjectFilterRouteParam.Owners, ADA.id);
    params.append(ProjectFilterRouteParam.Priorities, Priority.Low);
    mount(`${PROJECTS_PATH}?${params.toString()}`);
    expect(
      await screen.findByText("No projects match these filters")
    ).toBeInTheDocument();
    expect(screen.getByText(OWNER_CHIP)).toBeInTheDocument();
    expect(
      screen.getByText(`Priority: ${priorityLabel(Priority.Low)}`)
    ).toBeInTheDocument();
  });

  it("adopts a same-route link opened while the list stays mounted", async () => {
    const { navigation } = mount(PROJECTS_PATH);
    await filterToHighPriority();
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();

    act(() =>
      navigation.navigate(
        `${PROJECTS_PATH}?${ProjectFilterRouteParam.Owners}=${GRACE.id}`
      )
    );
    expect(await screen.findByText(`Owner: ${GRACE.name}`)).toBeInTheDocument();
    expect(screen.queryByText(HIGH_CHIP)).toBeNull();
    expect(screen.getByText(BOREALIS.name)).toBeInTheDocument();
    expect(screen.queryByText(APOLLO.name)).toBeNull();
    expect(
      currentParams(navigation).getAll(ProjectFilterRouteParam.Owners)
    ).toEqual([GRACE.id]);
  });

  it("keeps a filter in memory when storage refuses the write", async () => {
    blockStorageWrites();
    mount(PROJECTS_PATH);
    await filterToHighPriority();
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();
    expect(screen.getByText(APOLLO.name)).toBeInTheDocument();
    expect(screen.queryByText(BOREALIS.name)).toBeNull();
  });

  it("keeps a link's filters after restore when storage refuses the write", async () => {
    blockStorageWrites();
    const opened = mount(
      `${PROJECTS_PATH}?${ProjectFilterRouteParam.Priorities}=${Priority.High}`
    );
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();
    expect(screen.getByText(APOLLO.name)).toBeInTheDocument();
    expect(screen.queryByText(BOREALIS.name)).toBeNull();
    expect(
      currentParams(opened.navigation).getAll(
        ProjectFilterRouteParam.Priorities
      )
    ).toEqual([Priority.High]);
  });

  it("restores a stored filter more than a week after it was saved", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(SAVED_AT);
    const first = mount(PROJECTS_PATH);
    await filterToHighPriority();
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();

    first.view.unmount();
    vi.setSystemTime(SAVED_AT.getTime() + EIGHT_DAYS_MS);
    mount(PROJECTS_PATH);
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();
    expect(screen.getByText(APOLLO.name)).toBeInTheDocument();
    expect(screen.queryByText(BOREALIS.name)).toBeNull();
  });
});
