import type {
  AgentComponent,
  AgentComponentListResponse,
} from "@repo/api/src/types/agent-component";
import { FIXTURE_COMPONENTS } from "@repo/app/agents/components/workspace/agent-component-fixtures";
import type { AgentComponentsDataSource } from "@repo/app/agents/data-source/agent-components-data-source";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDesktopNavigation,
  type DesktopNavigation,
} from "../../../navigation/desktop-adapter";
import { AgentsView } from "../agents-view";

const RE_SKILLS_TAB = /skills/i;

const opened: DesktopNavigation[] = [];

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect = vi.fn();
      observe = vi.fn();
      unobserve = vi.fn();
    }
  );
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: "",
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    }))
  );
});

afterEach(() => {
  cleanup();
  for (const navigation of opened.splice(0)) {
    navigation.dispose();
  }
  globalThis.location.hash = "";
  localStorage.clear();
  vi.unstubAllGlobals();
});

function listDataSource(
  items: AgentComponent[] = FIXTURE_COMPONENTS
): AgentComponentsDataSource {
  return {
    scope: "agent-components:local",
    honorsDateWindow: false,
    list: () =>
      Promise.resolve({
        items,
        total: items.length,
      } satisfies AgentComponentListResponse),
    detail: () => Promise.reject(new Error("detail unused")),
  };
}

function openAgents(hash: string) {
  globalThis.location.hash = hash;
  const navigation = createDesktopNavigation();
  opened.push(navigation);
  const dataSource = listDataSource();
  const view = render(
    <AppCoreStoryProviders navigationAdapter={navigation.adapter}>
      <AgentsView dataSource={dataSource} />
    </AppCoreStoryProviders>
  );
  return { navigation, view };
}

async function goTo(navigation: DesktopNavigation, href: string) {
  act(() => {
    globalThis.location.hash = href;
  });
  await waitFor(() => expect(navigation.getHref()).toBe(href));
}

function skillsTab(): HTMLElement {
  return screen.getByRole("radio", { name: RE_SKILLS_TAB });
}

describe("Desktop AgentsView remembered type tab (PLN-2273 AC-11.8)", () => {
  it("restores the Skills tab after leaving the route and writes it into the hash", async () => {
    const first = openAgents("/agents");
    await screen.findByText("My Orchestrator Agent");
    fireEvent.click(skillsTab());
    await waitFor(() =>
      expect(screen.queryByText("My Orchestrator Agent")).toBeNull()
    );
    expect(screen.getByText("Python Expert Skill")).toBeDefined();

    first.view.unmount();
    await goTo(first.navigation, "/dashboard");
    await goTo(first.navigation, "/agents");
    render(
      <AppCoreStoryProviders navigationAdapter={first.navigation.adapter}>
        <AgentsView dataSource={listDataSource()} />
      </AppCoreStoryProviders>
    );

    await screen.findByText("Python Expert Skill");
    expect(screen.queryByText("My Orchestrator Agent")).toBeNull();
    expect(skillsTab().getAttribute("aria-checked")).toBe("true");
    await waitFor(() =>
      expect(globalThis.location.hash).toBe("#/agents?kind=skill")
    );
  });
});
