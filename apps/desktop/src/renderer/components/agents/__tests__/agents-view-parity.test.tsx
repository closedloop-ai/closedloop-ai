import {
  type AgentComponent,
  type AgentComponentDetail,
  AgentComponentKind,
  type AgentComponentListResponse,
  type AgentComponentQueryFilters,
} from "@repo/api/src/types/agent-component";
import { LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import {
  FIXTURE_COMPONENTS,
  makeComponent,
  makeDetail,
  USAGE_FIXTURE_COMPONENTS,
} from "@repo/app/agents/components/workspace/agent-component-fixtures";
import type { AgentComponentsDataSource } from "@repo/app/agents/data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import { ApiError } from "@repo/app/shared/api/api-error";
import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../optimization-analytics-panel", () => ({
  OptimizationAnalyticsPanel: () => <div data-testid="opt-panel" />,
}));

vi.mock("../../../navigation/detail-title-context", () => ({
  usePublishDetailTitle: () => {},
}));

import { AgentDetailView } from "../agent-detail-view";
import { AgentsView } from "../agents-view";

const RE_ALL_TAB = /^All$/;
const RE_COMMANDS_TAB = /commands/i;
const RE_SKILLS_TAB = /skills/i;
const RE_LOADING = /loading components/i;
const RE_NO_MATCH = /no components match/i;
const RE_NO_COMPONENTS_YET = /no components yet/i;
const RE_NO_SKILLS = /no skills yet/i;
const RE_NOT_FOUND = /component not found/i;
const RE_UNAVAILABLE = /component unavailable/i;
const RE_ALLOWED_TOOLS = /allowed tools/i;
const RE_MACHINE_ROOTED_PATH = /(^|\s)(\/Users\/|\/home\/|~\/|[A-Za-z]:\\)/;
const RE_BACK_TO_AGENTS = /back to agents/i;
const RE_USAGE_ORCHESTRATOR_ROW = /Usage Orchestrator/;
const RE_USAGE_COMMAND_ROW = /Usage Command/;

function listDataSource(
  items: AgentComponent[] = FIXTURE_COMPONENTS,
  onList?: (filters: AgentComponentQueryFilters) => void
): AgentComponentsDataSource {
  return {
    scope: "agent-components:local",
    honorsDateWindow: false,
    list: (filters) => {
      onList?.(filters);
      return Promise.resolve({
        items,
        total: items.length,
      } satisfies AgentComponentListResponse);
    },
    detail: () =>
      Promise.reject(new Error("detail unused in list parity tests")),
  };
}

function detailDataSource(
  detail: AgentComponentDetail
): AgentComponentsDataSource {
  return {
    scope: "agent-components:local",
    honorsDateWindow: false,
    list: () => Promise.reject(new Error("list unused in detail parity tests")),
    detail: () => Promise.resolve(detail),
  };
}

function Wrapper({
  children,
  dataSource,
}: {
  children: ReactNode;
  dataSource: AgentComponentsDataSource;
}) {
  return (
    <AppCoreStoryProviders>
      <AgentComponentsDataSourceProvider dataSource={dataSource}>
        {children}
      </AgentComponentsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

let restoreResizeObserver: (() => void) | undefined;
let restoreMatchMedia: (() => void) | undefined;

function installResizeObserver(): () => void {
  const originalDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "ResizeObserver"
  );
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    value: class {
      disconnect = vi.fn();
      observe = vi.fn();
      unobserve = vi.fn();
    },
  });
  return () => {
    if (originalDescriptor === undefined) {
      Reflect.deleteProperty(globalThis, "ResizeObserver");
      return;
    }
    Object.defineProperty(globalThis, "ResizeObserver", originalDescriptor);
  };
}

function installMatchMedia(): () => void {
  const originalDescriptor = Object.getOwnPropertyDescriptor(
    window,
    "matchMedia"
  );
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn(() => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: "",
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  });
  return () => {
    if (originalDescriptor === undefined) {
      Reflect.deleteProperty(window, "matchMedia");
      return;
    }
    Object.defineProperty(window, "matchMedia", originalDescriptor);
  };
}

beforeEach(() => {
  restoreResizeObserver = installResizeObserver();
  restoreMatchMedia = installMatchMedia();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  restoreResizeObserver?.();
  restoreResizeObserver = undefined;
  restoreMatchMedia?.();
  restoreMatchMedia = undefined;
  vi.restoreAllMocks();
});

describe("Desktop AgentsView list parity (ISS-4496)", () => {
  it("renders inventory rows from the seeded data source (real shared list)", async () => {
    render(
      <Wrapper dataSource={listDataSource()}>
        <AgentsView dataSource={listDataSource()} />
      </Wrapper>
    );

    expect(await screen.findByText("My Orchestrator Agent")).toBeDefined();
    expect(screen.getByText("Code Review Command")).toBeDefined();
    expect(screen.getByText("Python Expert Skill")).toBeDefined();

    expect(screen.getByRole("radio", { name: RE_ALL_TAB })).toBeDefined();
  });

  it("distinguishes loading from a true-empty inventory", async () => {
    const neverResolves: AgentComponentsDataSource = {
      scope: "agent-components:local",
      honorsDateWindow: false,
      list: () => new Promise(() => undefined),
      detail: () => new Promise(() => undefined),
    };

    const { unmount } = render(
      <Wrapper dataSource={neverResolves}>
        <AgentsView dataSource={neverResolves} />
      </Wrapper>
    );

    expect(screen.getByText(RE_LOADING)).toBeDefined();
    expect(screen.queryByText(RE_NO_MATCH)).toBeNull();
    expect(screen.queryByText(RE_NO_COMPONENTS_YET)).toBeNull();
    unmount();

    render(
      <Wrapper dataSource={listDataSource([])}>
        <AgentsView dataSource={listDataSource([])} />
      </Wrapper>
    );

    await waitFor(() =>
      expect(screen.getByText(RE_NO_COMPONENTS_YET)).toBeDefined()
    );
    expect(screen.queryByText(RE_LOADING)).toBeNull();
  });

  it("filters rows to the selected kind when a type tab is clicked (primary interaction)", async () => {
    render(
      <Wrapper dataSource={listDataSource()}>
        <AgentsView dataSource={listDataSource()} />
      </Wrapper>
    );

    await screen.findByText("My Orchestrator Agent");

    fireEvent.click(screen.getByRole("radio", { name: RE_COMMANDS_TAB }));

    await waitFor(() => {
      expect(screen.getByText("Code Review Command")).toBeDefined();
      expect(screen.queryByText("My Orchestrator Agent")).toBeNull();
      expect(screen.queryByText("Python Expert Skill")).toBeNull();
    });
  });

  it("renders each component's own usage counts and an aggregate that reconciles", async () => {
    render(
      <Wrapper dataSource={listDataSource(USAGE_FIXTURE_COMPONENTS)}>
        <AgentsView dataSource={listDataSource(USAGE_FIXTURE_COMPONENTS)} />
      </Wrapper>
    );

    await screen.findByText("Usage Orchestrator");

    const orchestratorRow = screen.getByRole("row", {
      name: RE_USAGE_ORCHESTRATOR_ROW,
    });
    expect(within(orchestratorRow).getByText("731")).toBeDefined();
    expect(within(orchestratorRow).getByText("17")).toBeDefined();

    const commandRow = screen.getByRole("row", { name: RE_USAGE_COMMAND_ROW });
    expect(within(commandRow).getByText("482")).toBeDefined();
    expect(within(commandRow).getByText("9")).toBeDefined();

    expect(within(summaryCard("Invocations")).getByText("1,213")).toBeDefined();
  });

  it("renders the LOC/$ summary card with its unavailable dash when no ratio was folded", async () => {
    render(
      <Wrapper dataSource={listDataSource()}>
        <AgentsView dataSource={listDataSource()} />
      </Wrapper>
    );

    await screen.findByText("My Orchestrator Agent");
    expect(
      within(summaryCard(LOC_PER_DOLLAR_LABEL)).getByText(KPI_NO_VALUE)
    ).toBeDefined();
  });

  it("shows the kind-named empty state (not the filter copy) for an empty tab", async () => {
    const onlySubagent = [
      makeComponent({
        id: "uuid-sub-1",
        slug: "subagent::solo",
        name: "Solo Agent",
        kind: AgentComponentKind.Subagent,
      }),
    ];

    render(
      <Wrapper dataSource={listDataSource(onlySubagent)}>
        <AgentsView dataSource={listDataSource(onlySubagent)} />
      </Wrapper>
    );

    await screen.findByText("Solo Agent");
    fireEvent.click(screen.getByRole("radio", { name: RE_SKILLS_TAB }));

    await waitFor(() => expect(screen.getByText(RE_NO_SKILLS)).toBeDefined());
    expect(screen.queryByText(RE_NO_MATCH)).toBeNull();
  });
});

describe("Desktop AgentDetailView detail parity (ISS-4496)", () => {
  it("renders the resolved component with a key derived field (Properties path)", async () => {
    render(
      <Wrapper dataSource={detailDataSource(makeDetail())}>
        <AgentDetailView
          agentSlug="subagent::orchestrator"
          backHref="#/agents"
        />
      </Wrapper>
    );

    expect(
      await screen.findByText("My Orchestrator Agent", { selector: "p" })
    ).toBeDefined();
    expect(screen.getByText(".claude/agents/orchestrator.md")).toBeDefined();
  });

  it("renders only the portable tail of a machine-absolute definition path", async () => {
    render(
      <Wrapper
        dataSource={detailDataSource(
          makeDetail({
            properties: {
              path: "/Users/someone/Code/proj/.claude/agents/orchestrator.md",
              format: "md",
            },
          })
        )}
      >
        <AgentDetailView
          agentSlug="subagent::orchestrator"
          backHref="#/agents"
        />
      </Wrapper>
    );

    expect(
      await screen.findByText("My Orchestrator Agent", { selector: "p" })
    ).toBeDefined();
    expect(screen.getByText(".claude/agents/orchestrator.md")).toBeDefined();
    expect(screen.queryByText(RE_MACHINE_ROOTED_PATH)).toBeNull();
  });

  it("renders per-kind definition detail for a Subagent (allowed tools)", async () => {
    const detail = makeDetail({
      kind: AgentComponentKind.Subagent,
      properties: {
        path: ".claude/agents/orchestrator.md",
        format: "md",
        allowedTools: ["Read", "Edit"],
      },
    });

    render(
      <Wrapper dataSource={detailDataSource(detail)}>
        <AgentDetailView
          agentSlug="subagent::orchestrator"
          backHref="#/agents"
        />
      </Wrapper>
    );

    await screen.findByText("My Orchestrator Agent", { selector: "p" });
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }));
    expect(screen.getByText(RE_ALLOWED_TOOLS)).toBeDefined();
    expect(screen.getByText("Read", { exact: true })).toBeDefined();
    expect(screen.getByText("Edit", { exact: true })).toBeDefined();
  });

  it("renders the not-found state (not 'unavailable') on a genuine 404", async () => {
    const notFound: AgentComponentsDataSource = {
      scope: "agent-components:local",
      honorsDateWindow: false,
      list: () => Promise.reject(new Error("list unused")),
      detail: () => Promise.reject(new ApiError("Not Found", 404)),
    };

    render(
      <Wrapper dataSource={notFound}>
        <AgentDetailView agentSlug="subagent::gone" backHref="#/agents" />
      </Wrapper>
    );

    await waitFor(() => expect(screen.getByText(RE_NOT_FOUND)).toBeDefined());
    expect(screen.queryByText(RE_UNAVAILABLE)).toBeNull();
    expect(
      screen.getByRole("link", { name: RE_BACK_TO_AGENTS }).getAttribute("href")
    ).toBe("#/agents");
  });

  it("renders the distinct 'unavailable' state on a transient provider error", async () => {
    const providerDown: AgentComponentsDataSource = {
      scope: "agent-components:local",
      honorsDateWindow: false,
      list: () => Promise.reject(new Error("list unused")),
      detail: () => Promise.reject(new ApiError("Service Unavailable", 503)),
    };

    render(
      <Wrapper dataSource={providerDown}>
        <AgentDetailView
          agentSlug="subagent::orchestrator"
          backHref="#/agents"
        />
      </Wrapper>
    );

    await waitFor(() => expect(screen.getByText(RE_UNAVAILABLE)).toBeDefined());
    expect(screen.queryByText(RE_NOT_FOUND)).toBeNull();
  });
});

function summaryCard(label: string): HTMLElement {
  const card = screen
    .getByRole("button", { name: `About ${label}` })
    .closest("[data-slot='card']");
  if (!(card instanceof HTMLElement)) {
    throw new Error(`Could not find the ${label} summary card`);
  }
  return card;
}
