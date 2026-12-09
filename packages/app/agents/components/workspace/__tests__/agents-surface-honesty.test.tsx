import {
  type AgentComponent,
  AgentComponentKind,
  type AgentComponentListResponse,
} from "@repo/api/src/types/agent-component";
import { AGENT_COMPONENT_AUTHORS_LABEL } from "@repo/app/agents/lib/agent-component-authors";
import { AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import {
  AGENTS_LIST_LOADING_COPY,
  AGENTS_LIST_READ_ERROR_TITLE,
} from "../../../lib/agents-list-state-copy";
import { makeComponent } from "../agent-component-fixtures";
import { TestAgentsList } from "./agents-list-test-harness";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const HONESTY_FLAGS = [AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY] as const;

const COMPONENTS_LABEL = "Components";
const SOURCE_COLUMN_LABEL = "Source";
const LOADING_CAPTION = "Loading…";
const UNAVAILABLE_CAPTION = "Unavailable";
const POPULATION_CAPTION = "matched by the current filters";
const TABLE_LOADING_COPY = AGENTS_LIST_LOADING_COPY.loadingLabel;
const TABLE_ERROR_COPY = AGENTS_LIST_READ_ERROR_TITLE;
const EM_DASH = "—";
const COMPONENT_LEAD_HEADER_RE = /Component/;

const ONE_ROW: AgentComponent[] = [
  makeComponent({
    id: "uuid-cmd-1",
    name: "Code Review Command",
    kind: AgentComponentKind.Command,
  }),
];

function resolvedSource(items: AgentComponent[]): AgentComponentsDataSource {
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

function pendingSource(): AgentComponentsDataSource {
  return {
    scope: "test",
    honorsDateWindow: false,
    list: () => new Promise<AgentComponentListResponse>(() => undefined),
    detail: () => Promise.reject(new Error("detail unused")),
  };
}

function failingSource(): AgentComponentsDataSource {
  return {
    scope: "test",
    honorsDateWindow: false,
    list: () => Promise.reject(new Error("inventory read failed")),
    detail: () => Promise.reject(new Error("detail unused")),
  };
}

function Wrapper({
  children,
  dataSource,
  enabledFlags,
}: {
  children: ReactNode;
  dataSource: AgentComponentsDataSource;
  enabledFlags?: readonly string[];
}) {
  return (
    <AppCoreStoryProviders enabledFlags={enabledFlags}>
      <AgentComponentsDataSourceProvider dataSource={dataSource}>
        {children}
      </AgentComponentsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

function componentsCard(): HTMLElement {
  const card = screen.getByText(COMPONENTS_LABEL).closest("[data-slot='card']");
  if (!card) {
    throw new Error("Components summary card not found");
  }
  return card as HTMLElement;
}

describe("ISS-5517 — the summary strip over an uncounted population", () => {
  it("withholds the zero after a failed read even with the honesty flag off", async () => {
    render(
      <Wrapper dataSource={failingSource()}>
        <TestAgentsList />
      </Wrapper>
    );

    expect(await screen.findByText(TABLE_ERROR_COPY)).toBeInTheDocument();
    const card = componentsCard();
    expect(card).toHaveTextContent(EM_DASH);
    expect(card).toHaveTextContent(UNAVAILABLE_CAPTION);
    expect(card).not.toHaveTextContent("0");
    expect(card).not.toHaveTextContent(POPULATION_CAPTION);
    expect(card).not.toHaveTextContent(LOADING_CAPTION);
  });

  it("still prints a measured zero with the honesty flag off", async () => {
    render(
      <Wrapper dataSource={resolvedSource([])}>
        <TestAgentsList />
      </Wrapper>
    );

    await waitFor(() =>
      expect(componentsCard()).toHaveTextContent(POPULATION_CAPTION)
    );
    const card = componentsCard();
    expect(card).toHaveTextContent("0");
    expect(card).not.toHaveTextContent(LOADING_CAPTION);
    expect(card).not.toHaveTextContent(UNAVAILABLE_CAPTION);
  });

  it("covers every always-present card, not only Components", async () => {
    render(
      <Wrapper dataSource={pendingSource()}>
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText(TABLE_LOADING_COPY);
    for (const label of [
      COMPONENTS_LABEL,
      "Invocations",
      AGENT_COMPONENT_AUTHORS_LABEL,
    ]) {
      const card = screen
        .getAllByText(label)
        .map((element) => element.closest("[data-slot='card']"))
        .find((element) => element !== null);
      expect(card).toHaveTextContent(LOADING_CAPTION);
      expect(card).not.toHaveTextContent("0");
    }
  });
});

describe("ISS-5528 — Source as an opt-in column", () => {
  it("drops Source from the default column set", async () => {
    render(
      <Wrapper
        dataSource={resolvedSource(ONE_ROW)}
        enabledFlags={HONESTY_FLAGS}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findAllByText("Code Review Command");
    expect(
      screen.getByRole("columnheader", { name: COMPONENT_LEAD_HEADER_RE })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("columnheader", { name: SOURCE_COLUMN_LABEL })
    ).toBeNull();
  });

  it("keeps Source in the default column set while the gate is closed", async () => {
    render(
      <Wrapper dataSource={resolvedSource(ONE_ROW)}>
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findAllByText("Code Review Command");
    expect(
      screen.getByRole("columnheader", { name: SOURCE_COLUMN_LABEL })
    ).toBeInTheDocument();
  });
});
