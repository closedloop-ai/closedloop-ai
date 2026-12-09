import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { makeComponent } from "@repo/app/agents/components/workspace/agent-component-fixtures";
import { AGENTS_LIST_SURFACE_V2_TEST_ID } from "@repo/app/agents/components/workspace/agents-list-surface-v2";
import type { AgentComponentsDataSource } from "@repo/app/agents/data-source/agent-components-data-source";
import {
  LIST_TOOLBAR_FILTER_LABEL,
  LIST_TOOLBAR_SEARCH_LABEL,
} from "@repo/app/shared/components/list-toolbar-copy";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../navigation/route-table", () => ({
  agentDetailHref: (slug: string) => `#/agents/${slug}`,
}));

import { AgentsView } from "../agents-view";

const PLUGIN_ROW_NAME = "iss-9398/release-notes";
const PLUGIN_ROW_SLUG = "plugin::iss-9398-release-notes";

function pluginInventorySource(): AgentComponentsDataSource {
  const plugin = makeComponent({
    id: "uuid-iss-9398-plugin",
    invocations: 4,
    kind: AgentComponentKind.Plugin,
    name: PLUGIN_ROW_NAME,
    sessions: 1,
    slug: PLUGIN_ROW_SLUG,
  });
  return {
    detail: () => Promise.reject(new Error("detail unused in mount tests")),
    honorsDateWindow: false,
    list: () => Promise.resolve({ items: [plugin], total: 1 }),
    scope: "agent-components:test",
  };
}

function renderAgentsView() {
  return render(
    <AppCoreStoryProviders enabledFlags={[]}>
      <AgentsView dataSource={pluginInventorySource()} />
    </AppCoreStoryProviders>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("desktop AgentsView mount (ISS-9398)", () => {
  it("mounts the real complete surface", async () => {
    renderAgentsView();

    expect(
      await screen.findByTestId(AGENTS_LIST_SURFACE_V2_TEST_ID)
    ).toBeTruthy();
  });
});

describe("desktop AgentsView row route (ISS-9398)", () => {
  it("links a row by the component's identity slug, not its DB id", async () => {
    renderAgentsView();

    const link = await screen.findByRole("link", { name: PLUGIN_ROW_NAME });
    expect(link.getAttribute("href")).toBe(`#/agents/${PLUGIN_ROW_SLUG}`);
  });
});

describe("desktop AgentsView toolbar", () => {
  it("renders the shared list toolbar", async () => {
    renderAgentsView();

    expect(
      await screen.findByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: LIST_TOOLBAR_FILTER_LABEL })
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Group" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Options" })).toBeTruthy();
  });
});

describe("desktop AgentsView pagination", () => {
  it("renders the shared footer with its rows-per-page select", async () => {
    renderAgentsView();

    expect(
      await screen.findByRole("combobox", { name: PAGE_SIZE_LABEL })
    ).toBeTruthy();
  });
});

const PAGE_SIZE_LABEL = "Rows per page";
