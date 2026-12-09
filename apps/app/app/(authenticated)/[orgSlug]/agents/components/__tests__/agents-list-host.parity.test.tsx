import {
  type AgentComponent,
  AgentComponentKind,
  type AgentComponentListResponse,
  type AgentComponentQueryFilters,
} from "@repo/api/src/types/agent-component";
import {
  FIXTURE_COMPONENTS,
  makeComponent,
  USAGE_FIXTURE_COMPONENTS,
} from "@repo/app/agents/components/workspace/agent-component-fixtures";
import type { AgentComponentsDataSource } from "@repo/app/agents/data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useSyncExternalStore } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

function createNavSearchStore() {
  let params = new URLSearchParams();
  const listeners = new Set<() => void>();
  let snapshot = params;
  const applyHref = (href: string) => {
    const q = href.includes("?") ? href.slice(href.indexOf("?") + 1) : "";
    params = new URLSearchParams(q);
    snapshot = params;
    for (const l of listeners) {
      l();
    }
  };
  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  };
  const getSnapshot = () => snapshot;
  const useSnapshot = () =>
    useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const reset = () => {
    params = new URLSearchParams();
    snapshot = params;
    for (const l of listeners) {
      l();
    }
  };
  return { applyHref, useSnapshot, reset };
}

const navSearchStore = createNavSearchStore();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: (href: string) => navSearchStore.applyHref(href),
    replace: (href: string) => navSearchStore.applyHref(href),
    back: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => "/org-test/agents",
  useSearchParams: () => navSearchStore.useSnapshot(),
  useParams: () => ({ orgSlug: "org-test" }),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "org-test",
}));

const RE_ALL_TAB = /^All$/;
const RE_COMMANDS_TAB = /commands/i;
const RE_SKILLS_TAB = /skills/i;
const RE_LOADING = /loading components/i;
const RE_NO_MATCH = /no components match/i;
const RE_NO_COMPONENTS_YET = /no components yet/i;
const RE_NO_SKILLS = /no skills yet/i;
const RE_USAGE_ORCHESTRATOR_ROW = /Usage Orchestrator/;
const RE_USAGE_COMMAND_ROW = /Usage Command/;

function listDataSource(
  items: AgentComponent[] = FIXTURE_COMPONENTS,
  onList?: (filters: AgentComponentQueryFilters) => void
): AgentComponentsDataSource {
  return {
    scope: "agent-components:http",
    honorsDateWindow: true,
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

describe("AgentsListHost web list parity (ISS-4496)", () => {
  beforeEach(() => {
    navSearchStore.reset();
  });

  it("renders inventory rows from the seeded data source (real web adapter)", async () => {
    const { AgentsListHost } = await import("../agents-list-host");

    render(
      <Wrapper dataSource={listDataSource()}>
        <AgentsListHost />
      </Wrapper>
    );

    expect(
      await screen.findByText("My Orchestrator Agent")
    ).toBeInTheDocument();
    expect(screen.getByText("Code Review Command")).toBeInTheDocument();
    expect(screen.getByText("Python Expert Skill")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: RE_ALL_TAB })).toBeInTheDocument();
  }, 15_000);

  it("routes each row to the org-scoped detail href by slug", async () => {
    const { AgentsListHost } = await import("../agents-list-host");

    render(
      <Wrapper dataSource={listDataSource()}>
        <AgentsListHost />
      </Wrapper>
    );

    const link = await screen.findByRole("link", {
      name: "My Orchestrator Agent",
    });
    expect(link).toHaveAttribute(
      "href",
      "/org-test/agents/subagent%3A%3Aorchestrator"
    );
  }, 15_000);

  it("distinguishes loading from a true-empty inventory", async () => {
    const { AgentsListHost } = await import("../agents-list-host");

    const neverResolves: AgentComponentsDataSource = {
      scope: "agent-components:http",
      honorsDateWindow: true,
      list: () => new Promise(() => undefined),
      detail: () => new Promise(() => undefined),
    };

    const { unmount } = render(
      <Wrapper dataSource={neverResolves}>
        <AgentsListHost />
      </Wrapper>
    );

    expect(screen.getByText(RE_LOADING)).toBeInTheDocument();
    expect(screen.queryByText(RE_NO_MATCH)).not.toBeInTheDocument();
    expect(screen.queryByText(RE_NO_COMPONENTS_YET)).not.toBeInTheDocument();
    unmount();

    render(
      <Wrapper dataSource={listDataSource([])}>
        <AgentsListHost />
      </Wrapper>
    );

    await waitFor(() =>
      expect(screen.getByText(RE_NO_COMPONENTS_YET)).toBeInTheDocument()
    );
    expect(screen.queryByText(RE_LOADING)).not.toBeInTheDocument();
  });

  it("filters rows to the selected kind when a type tab is clicked (primary interaction)", async () => {
    const user = userEvent.setup();
    const { AgentsListHost } = await import("../agents-list-host");

    render(
      <Wrapper dataSource={listDataSource()}>
        <AgentsListHost />
      </Wrapper>
    );

    await screen.findByText("My Orchestrator Agent");

    await user.click(screen.getByRole("radio", { name: RE_COMMANDS_TAB }));

    await waitFor(() => {
      expect(screen.getByText("Code Review Command")).toBeInTheDocument();
      expect(
        screen.queryByText("My Orchestrator Agent")
      ).not.toBeInTheDocument();
      expect(screen.queryByText("Python Expert Skill")).not.toBeInTheDocument();
    });
  });

  it("renders each component's own usage counts and an aggregate that reconciles", async () => {
    const { AgentsListHost } = await import("../agents-list-host");

    render(
      <Wrapper dataSource={listDataSource(USAGE_FIXTURE_COMPONENTS)}>
        <AgentsListHost />
      </Wrapper>
    );

    await screen.findByText("Usage Orchestrator");

    const orchestratorRow = screen.getByRole("row", {
      name: RE_USAGE_ORCHESTRATOR_ROW,
    });
    expect(within(orchestratorRow).getByText("731")).toBeInTheDocument();
    expect(within(orchestratorRow).getByText("17")).toBeInTheDocument();

    const commandRow = screen.getByRole("row", { name: RE_USAGE_COMMAND_ROW });
    expect(within(commandRow).getByText("482")).toBeInTheDocument();
    expect(within(commandRow).getByText("9")).toBeInTheDocument();

    expect(within(invocationsCard()).getByText("1,213")).toBeInTheDocument();
  });

  it("shows the kind-named empty state (not the filter copy) for an empty tab", async () => {
    const user = userEvent.setup();
    const { AgentsListHost } = await import("../agents-list-host");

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
        <AgentsListHost />
      </Wrapper>
    );

    await screen.findByText("Solo Agent");
    await user.click(screen.getByRole("radio", { name: RE_SKILLS_TAB }));

    await waitFor(() =>
      expect(screen.getByText(RE_NO_SKILLS)).toBeInTheDocument()
    );
    expect(screen.queryByText(RE_NO_MATCH)).not.toBeInTheDocument();
  });
});

function invocationsCard(): HTMLElement {
  const card = screen
    .getByRole("button", { name: "About Invocations" })
    .closest("[data-slot='card']");
  if (!(card instanceof HTMLElement)) {
    throw new Error("Could not find the Invocations summary card");
  }
  return card;
}
