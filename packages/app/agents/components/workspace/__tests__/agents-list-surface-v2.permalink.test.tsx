import {
  type AgentComponent,
  AgentComponentKind,
  type AgentComponentListResponse,
} from "@repo/api/src/types/agent-component";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { ApiAdapterProvider } from "../../../../shared/api/provider";
import { AuthAdapterProvider } from "../../../../shared/auth/provider";
import { createStaticAuthAdapter } from "../../../../shared/auth/static-auth-adapter";
import { FeatureFlagAdapterProvider } from "../../../../shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../../shared/feature-flags/static-feature-flag-adapter";
import { EXPECTED_TYPE_TAB_SEGMENTS } from "../../../__tests__/type-tab-strip-vocabulary";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { makeComponent } from "../agent-component-fixtures";
import { TestAgentsList } from "./agents-list-test-harness";

const RE_ALL_TAB = /^All$/;
const TYPE_TAB_GROUP_NAME = "Component type";
const RE_COMMANDS_TAB = /^Commands$/;

const FIXTURE: AgentComponent[] = [
  makeComponent({
    id: "uuid-sub-1",
    name: "My Orchestrator Agent",
    kind: AgentComponentKind.Subagent,
  }),
  makeComponent({
    id: "uuid-cmd-1",
    name: "Code Review Command",
    kind: AgentComponentKind.Command,
  }),
  makeComponent({
    id: "uuid-tool-1",
    name: "Bash Tool",
    kind: AgentComponentKind.Tool,
  }),
  makeComponent({
    id: "uuid-orch-1",
    name: "ToolSearch Orchestration",
    kind: AgentComponentKind.Orchestration,
  }),
];

function testDataSource(items: AgentComponent[]): AgentComponentsDataSource {
  return {
    scope: "test",
    honorsDateWindow: false,
    list: () =>
      Promise.resolve({
        items,
        total: items.length,
      } satisfies AgentComponentListResponse),
    detail: () => Promise.reject(new Error("detail unused")),
  };
}

function queryOf(href: string): URLSearchParams {
  const q = href.indexOf("?");
  return new URLSearchParams(q === -1 ? "" : href.slice(q + 1));
}

function renderWorkspace(options: {
  initialPath: string;
  enabledFlags?: readonly string[];
  items?: AgentComponent[];
}) {
  const nav = createMemoryNavigation({
    initialPath: options.initialPath,
    orgSlug: "org-test",
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const flags = createStaticFeatureFlagAdapter({
    enabledFlags: options.enabledFlags,
  });
  const apiAdapter = {
    resolveApiOrigin: () => "http://test.invalid",
    fetch: () => Promise.reject(new Error("no network in permalink tests")),
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <NavigationProvider adapter={nav.adapter}>
        <AuthAdapterProvider adapter={createStaticAuthAdapter()}>
          <FeatureFlagAdapterProvider adapter={flags}>
            <ApiAdapterProvider adapter={apiAdapter}>
              <AgentComponentsDataSourceProvider
                dataSource={testDataSource(options.items ?? FIXTURE)}
              >
                {children}
              </AgentComponentsDataSourceProvider>
            </ApiAdapterProvider>
          </FeatureFlagAdapterProvider>
        </AuthAdapterProvider>
      </NavigationProvider>
    </QueryClientProvider>
  );
  const view = render(<TestAgentsList />, { wrapper });
  return { nav, ...view };
}

describe("AgentsListSurfaceV2 type-tab vocabulary (ISS-6271)", () => {
  it("selects each segment from its own ?kind= permalink value", async () => {
    const kindSegments = EXPECTED_TYPE_TAB_SEGMENTS.filter(
      (tab) => tab.value !== "all"
    );
    for (const segment of kindSegments) {
      const view = renderWorkspace({
        initialPath: `/agents?kind=${segment.value}`,
        enabledFlags: [],
      });
      await screen.findByRole("radiogroup", { name: TYPE_TAB_GROUP_NAME });
      const selected = within(typeTabStrip())
        .getAllByRole("radio")
        .find((tab) => tab.getAttribute("data-state") === "on");

      expect(selected?.getAttribute("aria-label")).toBe(segment.label);
      view.unmount();
    }
  });
});

describe("AgentsListSurfaceV2 type-tab permalink (FEA-3557)", () => {
  it("deep-links straight to the Commands tab from ?kind=command", async () => {
    renderWorkspace({ initialPath: "/agents?kind=command" });

    await screen.findByText("Code Review Command");
    await waitFor(() => {
      expect(
        screen.queryByText("My Orchestrator Agent")
      ).not.toBeInTheDocument();
    });
    expect(
      screen.getByRole("radio", { name: RE_COMMANDS_TAB })
    ).toHaveAttribute("data-state", "on");
  });

  it("clicking a tab writes the ?kind= param (URL round-trip)", async () => {
    const user = userEvent.setup();
    const { nav } = renderWorkspace({ initialPath: "/agents" });

    await screen.findByText("My Orchestrator Agent");
    await user.click(screen.getByRole("radio", { name: RE_COMMANDS_TAB }));

    await waitFor(() => {
      expect(queryOf(nav.getCurrentHref()).get("kind")).toBe("command");
    });
    await waitFor(() => {
      expect(
        screen.queryByText("My Orchestrator Agent")
      ).not.toBeInTheDocument();
    });
  });

  it("selecting All removes the ?kind= param (default cleanup)", async () => {
    const user = userEvent.setup();
    const { nav } = renderWorkspace({ initialPath: "/agents?kind=command" });

    await screen.findByText("Code Review Command");
    await user.click(screen.getByRole("radio", { name: RE_ALL_TAB }));

    await waitFor(() => {
      expect(queryOf(nav.getCurrentHref()).get("kind")).toBeNull();
    });
    await screen.findByText("My Orchestrator Agent");
  });

  it("falls back to All for a scoped-out kind (?kind=orchestration, FEA-4019)", async () => {
    renderWorkspace({ initialPath: "/agents?kind=orchestration" });

    await screen.findByText("My Orchestrator Agent");
    await screen.findByText("Bash Tool");
    expect(screen.getByRole("radio", { name: RE_ALL_TAB })).toHaveAttribute(
      "data-state",
      "on"
    );
  });

  it("falls back to All for an unknown kind (bogus ?kind=)", async () => {
    renderWorkspace({ initialPath: "/agents?kind=bogus-kind" });

    await screen.findByText("My Orchestrator Agent");
    await screen.findByText("Bash Tool");
    expect(screen.getByRole("radio", { name: RE_ALL_TAB })).toHaveAttribute(
      "data-state",
      "on"
    );
  });
});

function typeTabStrip(): HTMLElement {
  return screen.getByRole("radiogroup", { name: TYPE_TAB_GROUP_NAME });
}
