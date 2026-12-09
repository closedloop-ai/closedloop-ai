import {
  type AgentComponent,
  AgentComponentKind,
  type AgentComponentListResponse,
} from "@repo/api/src/types/agent-component";
import { makeComponent } from "@repo/app/agents/components/workspace/agent-component-fixtures";
import type { AgentComponentsDataSource } from "@repo/app/agents/data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import {
  LIST_TOOLBAR_FILTER_LABEL,
  LIST_TOOLBAR_SEARCH_LABEL,
} from "@repo/app/shared/components/list-toolbar-copy";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => "/org-test/agents",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ orgSlug: "org-test" }),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "org-test",
}));

describe("AgentsListHost (web adapter)", () => {
  it("renders the full desktop tab set (Tools/MCPs/Hooks) by default with no flag", async () => {
    const { AgentsListHost } = await import("../agents-list-host");

    render(
      <Wrapper>
        <AgentsListHost />
      </Wrapper>
    );

    expect(
      await screen.findByRole("radio", { name: RE_AGENTS_TAB })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: RE_PLUGINS_TAB })
    ).toBeInTheDocument();

    expect(screen.getByRole("radio", { name: RE_MCP_TAB })).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: RE_TOOLS_TAB })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: RE_HOOKS_TAB })
    ).toBeInTheDocument();
  }, 10_000);

  it("renders the shared footer with its rows-per-page select", async () => {
    const { AgentsListHost } = await import("../agents-list-host");

    render(
      <Wrapper>
        <AgentsListHost />
      </Wrapper>
    );

    expect(
      await screen.findByRole("combobox", { name: PAGE_SIZE_LABEL })
    ).toBeInTheDocument();
  }, 10_000);

  it("renders the shared list toolbar", async () => {
    const { AgentsListHost } = await import("../agents-list-host");

    render(
      <Wrapper>
        <AgentsListHost />
      </Wrapper>
    );

    expect(
      await screen.findByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: LIST_TOOLBAR_FILTER_LABEL })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Group" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Options" })).toBeInTheDocument();
  }, 10_000);

  it("links each row to the detail route by encoded slug, not id", async () => {
    const { AgentsListHost } = await import("../agents-list-host");

    render(
      <Wrapper>
        <AgentsListHost />
      </Wrapper>
    );

    const link = await screen.findByRole("link", { name: RE_HREF_ROW });
    expect(link).toHaveAttribute(
      "href",
      "/org-test/agents/subagent%3A%3Ahref-probe"
    );
    expect(link.getAttribute("href")).not.toContain("uuid-href-1");
  });

  it("shows installed plugin inventory on the Plugins tab", async () => {
    const user = userEvent.setup();
    const { AgentsListHost } = await import("../agents-list-host");

    render(
      <Wrapper>
        <AgentsListHost />
      </Wrapper>
    );

    await user.click(
      await screen.findByRole("radio", { name: RE_PLUGINS_TAB })
    );

    expect(await screen.findByText("Installed Plugin")).toBeInTheDocument();
  });
});

const RE_AGENTS_TAB = /agents/i;
const RE_PLUGINS_TAB = /plugins/i;
const RE_MCP_TAB = /^MCPs$/;
const RE_TOOLS_TAB = /^Tools$/;
const RE_HOOKS_TAB = /^Hooks$/;
const RE_HREF_ROW = /Href Probe Agent/;

const FIXTURE: AgentComponent[] = [
  makeComponent({
    id: "uuid-sub-1",
    name: "My Orchestrator Agent",
    kind: AgentComponentKind.Subagent,
  }),
  makeComponent({
    id: "uuid-mcp-1",
    name: "Linear MCP",
    kind: AgentComponentKind.Mcp,
  }),
  makeComponent({
    id: "uuid-tool-1",
    name: "Bash Tool",
    kind: AgentComponentKind.Tool,
  }),
  makeComponent({
    id: "uuid-hook-1",
    name: "PreCommit Hook",
    kind: AgentComponentKind.Hook,
  }),
  makeComponent({
    id: "uuid-plugin-1",
    name: "Installed Plugin",
    kind: AgentComponentKind.Plugin,
  }),
  makeComponent({
    id: "uuid-href-1",
    slug: "subagent::href-probe",
    name: "Href Probe Agent",
    kind: AgentComponentKind.Subagent,
  }),
];

function testDataSource(): AgentComponentsDataSource {
  return {
    scope: "agent-components:http",
    honorsDateWindow: true,
    list: () =>
      Promise.resolve({
        items: FIXTURE,
        total: FIXTURE.length,
      } satisfies AgentComponentListResponse),
    detail: () => Promise.reject(new Error("detail unused")),
  };
}

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <AppCoreStoryProviders>
      <AgentComponentsDataSourceProvider dataSource={testDataSource()}>
        {children}
      </AgentComponentsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

const PAGE_SIZE_LABEL = "Rows per page";
