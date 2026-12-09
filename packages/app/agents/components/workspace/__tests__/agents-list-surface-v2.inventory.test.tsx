import {
  type AgentComponent,
  AgentComponentKind,
  type AgentComponentListResponse,
  type AgentComponentQueryFilters,
} from "@repo/api/src/types/agent-component";
import {
  FIXTURE_COMPONENTS,
  makeComponent,
} from "@repo/app/agents/components/workspace/agent-component-fixtures";
import { AGENT_COMPONENT_AUTHORS_LABEL } from "@repo/app/agents/lib/agent-component-authors";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  LIST_TOOLBAR_FILTER_LABEL,
  LIST_TOOLBAR_SEARCH_LABEL,
} from "../../../../shared/components/list-toolbar-copy";
import { openFilterFields } from "../../../../shared/test-fixtures/toolbar-popover";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import {
  TestAgentsList,
  testDataSource,
  Wrapper,
} from "./agents-list-test-harness";

const RE_COMMANDS_TAB = /commands/i;
const RE_SKILLS_TAB = /skills/i;
const RE_NO_MATCH = /no components match/i;
const RE_NO_SKILLS = /no skills yet/i;
const RE_NEXT_PAGE = /go to next page/i;
const RE_LAST_60_DAYS = /last 60 days/i;
const RE_FILTER_BUTTON = new RegExp(`^${LIST_TOOLBAR_FILTER_LABEL}$`);
const RE_AUTHORS_FACET = new RegExp(`^${AGENT_COMPONENT_AUTHORS_LABEL}$`);
const RE_BOB_COLLABORATOR_OPTION = /bob/i;
const RE_ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
const RE_NEW_BADGE = /discovered in the last 7 days/i;
const RE_NEW_TEXT = /^New$/;
const RE_SEARCH_BOX = new RegExp(`^${LIST_TOOLBAR_SEARCH_LABEL}$`);
const MULTI_PAGE_INTERACTION_TIMEOUT_MS = 30_000;

const RECENT_FIRST_SEEN = new Date(
  Date.now() - 2 * 24 * 60 * 60 * 1000
).toISOString();
const OLD_FIRST_SEEN = new Date(
  Date.now() - 30 * 24 * 60 * 60 * 1000
).toISOString();

describe("AgentsListSurfaceV2", () => {
  it("shows a kind-named empty state (not the filter copy) for an empty tab", async () => {
    const user = userEvent.setup();

    render(
      <Wrapper
        dataSource={testDataSource([
          makeComponent({
            id: "uuid-sub-1",
            name: "My Agent",
            kind: AgentComponentKind.Subagent,
          }),
        ])}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("My Agent");

    await user.click(screen.getByRole("radio", { name: RE_SKILLS_TAB }));

    await waitFor(() => {
      expect(screen.getByText(RE_NO_SKILLS)).toBeInTheDocument();
    });
    expect(screen.queryByText(RE_NO_MATCH)).not.toBeInTheDocument();
  });

  const rowLinks = () =>
    screen
      .getAllByRole("link")
      .filter((el) => el.getAttribute("href")?.startsWith("/agents/"));

  it("caps the list at one page while the summary counts the full set", async () => {
    const user = userEvent.setup();
    const many = manyComponents(60, "Paged", { invocations: 10 });

    render(
      <Wrapper dataSource={testDataSource(many)}>
        <TestAgentsList getComponentHref={(c) => `/agents/${c.id}`} />
      </Wrapper>
    );

    await waitFor(() => expect(rowLinks()).toHaveLength(50));

    expect(screen.getByText("600")).toBeInTheDocument();

    await user.click(screen.getByLabelText(RE_NEXT_PAGE));
    await waitFor(() => expect(rowLinks()).toHaveLength(10));
  });

  it(
    "resets to page 1 when a filter narrows to a still-multi-page subset",
    async () => {
      const subagents = manyComponents(51, "Subagent", { invocations: 1 });
      const commands = manyComponents(51, "Command", {
        kind: AgentComponentKind.Command,
      }).map((command, index) => ({
        ...command,
        invocations: COMMAND_TOP_INVOCATIONS - index,
      }));

      render(
        <Wrapper dataSource={testDataSource([...subagents, ...commands])}>
          <TestAgentsList getComponentHref={(c) => `/agents/${c.id}`} />
        </Wrapper>
      );

      await waitFor(() => expect(rowLinks()).toHaveLength(50));
      fireEvent.click(screen.getByLabelText(RE_NEXT_PAGE));
      await waitFor(() =>
        expect(screen.queryByText("Command 00")).not.toBeInTheDocument()
      );

      fireEvent.click(screen.getByRole("radio", { name: RE_COMMANDS_TAB }));
      await waitFor(() => {
        expect(screen.getByText("Command 00")).toBeInTheDocument();
      });
      expect(rowLinks()).toHaveLength(50);
      expect(screen.queryByText(RE_NO_MATCH)).not.toBeInTheDocument();
    },
    MULTI_PAGE_INTERACTION_TIMEOUT_MS
  );

  it(
    "narrows the rendered rows to the typed query and resets to page 1",
    async () => {
      const alphas = manyComponents(51, "Alpha");
      const betas = manyComponents(51, "Beta");

      render(
        <Wrapper dataSource={testDataSource([...alphas, ...betas])}>
          <TestAgentsList getComponentHref={(c) => `/agents/${c.id}`} />
        </Wrapper>
      );

      await waitFor(() => expect(rowLinks()).toHaveLength(50));
      fireEvent.click(screen.getByLabelText(RE_NEXT_PAGE));
      await waitFor(() =>
        expect(screen.queryByText("Alpha 00")).not.toBeInTheDocument()
      );

      const searchBox = screen.getByLabelText(RE_SEARCH_BOX);
      fireEvent.change(searchBox, { target: { value: "Alpha" } });

      await waitFor(() => {
        expect(screen.getByText("Alpha 00")).toBeInTheDocument();
      });
      expect(rowLinks()).toHaveLength(50);
      expect(screen.queryByText("Beta 00")).not.toBeInTheDocument();
      expect(screen.queryByText(RE_NO_MATCH)).not.toBeInTheDocument();
    },
    MULTI_PAGE_INTERACTION_TIMEOUT_MS
  );

  it("shows the empty state when the search query matches nothing", async () => {
    const user = userEvent.setup();

    render(
      <Wrapper dataSource={testDataSource()}>
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("My Orchestrator Agent");

    await user.type(
      screen.getByLabelText(RE_SEARCH_BOX),
      "zzz-no-such-component"
    );

    await waitFor(() => {
      expect(screen.getByText(RE_NO_MATCH)).toBeInTheDocument();
      expect(
        screen.queryByText("My Orchestrator Agent")
      ).not.toBeInTheDocument();
    });
  });

  it("selecting a time window re-queries the server with a startDate param", async () => {
    const user = userEvent.setup();
    const captured: AgentComponentQueryFilters[] = [];

    render(
      <Wrapper
        dataSource={testDataSource(FIXTURE_COMPONENTS, (f) => captured.push(f))}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("My Orchestrator Agent");
    expect(captured[0]?.startDate).toBeUndefined();

    await user.click(screen.getByRole("radio", { name: RE_LAST_60_DAYS }));
    await waitFor(() => {
      const windowed = captured.find((f) => typeof f.startDate === "string");
      expect(windowed?.startDate).toMatch(RE_ISO_DATETIME);
    });
  });

  it("keeps Authors facet options for authors with no in-window usage when the window narrows (FEA-3202)", async () => {
    const user = userEvent.setup();
    const allTime = [
      makeComponent({
        id: "u-alice",
        name: "Alice Agent",
        collaborators: ["alice"],
      }),
      makeComponent({
        id: "u-bob",
        name: "Bob Agent",
        collaborators: ["bob"],
      }),
    ];
    const windowed = [
      makeComponent({
        id: "u-alice",
        name: "Alice Agent",
        collaborators: ["alice"],
      }),
    ];
    const dataSource: AgentComponentsDataSource = {
      scope: "agent-components:http",
      honorsDateWindow: true,
      list: (filters) =>
        Promise.resolve({
          items: typeof filters.startDate === "string" ? windowed : allTime,
          total: 0,
        } satisfies AgentComponentListResponse),
      detail: () => Promise.reject(new Error("detail unused in list tests")),
    };

    render(
      <Wrapper dataSource={dataSource}>
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("Alice Agent");
    expect(screen.getByText("Bob Agent")).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: RE_LAST_60_DAYS }));
    await waitFor(() =>
      expect(screen.queryByText("Bob Agent")).not.toBeInTheDocument()
    );

    await openFilterFields(user, RE_FILTER_BUTTON);
    await user.hover(screen.getByRole("menuitem", { name: RE_AUTHORS_FACET }));
    await waitFor(() =>
      expect(
        screen.getByRole("menuitem", { name: RE_BOB_COLLABORATOR_OPTION })
      ).toBeVisible()
    );
  });

  it("renders a New dot (not a text pill) for a component discovered in the last 7 days", async () => {
    render(
      <Wrapper
        dataSource={testDataSource([
          makeComponent({
            id: "uuid-recent",
            name: "Freshly Discovered Agent",
            kind: AgentComponentKind.Subagent,
            firstSeenAt: RECENT_FIRST_SEEN,
          }),
        ])}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("Freshly Discovered Agent");
    const dot = screen.getByTestId("agent-new-dot");
    expect(dot).toBeInTheDocument();
    expect(dot).toHaveAccessibleName(RE_NEW_BADGE);
    expect(screen.queryByText(RE_NEW_TEXT)).not.toBeInTheDocument();
  });

  it("does not render a New dot for a component discovered long ago", async () => {
    render(
      <Wrapper
        dataSource={testDataSource([
          makeComponent({
            id: "uuid-old",
            name: "Long-Lived Agent",
            kind: AgentComponentKind.Subagent,
            firstSeenAt: OLD_FIRST_SEEN,
          }),
        ])}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("Long-Lived Agent");
    expect(screen.queryByTestId("agent-new-dot")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(RE_NEW_BADGE)).not.toBeInTheDocument();
  });

  it("renders the New and Active dots inline together for a fresh, recently-invoked component", async () => {
    const recentInvoke = new Date(Date.now() - 60 * 1000).toISOString();
    render(
      <Wrapper
        dataSource={testDataSource([
          makeComponent({
            id: "uuid-new-and-active",
            name: "Fresh Active Agent",
            kind: AgentComponentKind.Subagent,
            firstSeenAt: RECENT_FIRST_SEEN,
            lastInvokedAt: recentInvoke,
          }),
        ])}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("Fresh Active Agent");
    const newDot = screen.getByTestId("agent-new-dot");
    const activeDot = screen.getByTestId("agent-active-dot");
    expect(newDot).toBeInTheDocument();
    expect(activeDot).toBeInTheDocument();
    const nameSpan = screen.getByText("Fresh Active Agent").parentElement;
    expect(nameSpan).toContainElement(newDot);
    expect(nameSpan).toContainElement(activeDot);
  });

  it("renders the active pulse dot for a recently-invoked component and not for a stale one", async () => {
    const now = Date.now();
    const recent = new Date(now - 60 * 1000).toISOString();
    const stale = new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString();

    render(
      <Wrapper
        dataSource={testDataSource([
          makeComponent({
            id: "uuid-live",
            name: "Live Component",
            kind: AgentComponentKind.Subagent,
            lastInvokedAt: recent,
          }),
          makeComponent({
            id: "uuid-stale",
            name: "Stale Component",
            kind: AgentComponentKind.Subagent,
            lastSeenAt: recent,
            lastInvokedAt: stale,
          }),
        ])}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("Live Component");
    await screen.findByText("Stale Component");

    const dots = screen.getAllByTestId("agent-active-dot");
    expect(dots).toHaveLength(1);
    expect(dots[0]).toHaveAccessibleName("Active in the last hour");

    const liveName = screen.getByText("Live Component");
    expect(liveName.parentElement).toContainElement(dots[0]);
    const staleName = screen.getByText("Stale Component");
    expect(staleName.parentElement).not.toContainElement(dots[0]);
  });

  it("renders no active dot when a component has never been invoked", async () => {
    const fresh = new Date(Date.now() - 60 * 1000).toISOString();
    render(
      <Wrapper
        dataSource={testDataSource([
          makeComponent({
            id: "uuid-never-invoked",
            name: "Never Invoked Component",
            kind: AgentComponentKind.Config,
            lastSeenAt: fresh,
            lastInvokedAt: undefined,
          }),
        ])}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("Never Invoked Component");
    expect(screen.queryByTestId("agent-active-dot")).not.toBeInTheDocument();
  });
});

function manyComponents(
  count: number,
  label: string,
  overrides: Partial<AgentComponent> = {}
): AgentComponent[] {
  return Array.from({ length: count }, (_, index) =>
    makeComponent({
      kind: AgentComponentKind.Subagent,
      ...overrides,
      id: `uuid-${label}-${index}`,
      name: `${label} ${String(index).padStart(2, "0")}`,
    })
  );
}

const COMMAND_TOP_INVOCATIONS = 1000;
