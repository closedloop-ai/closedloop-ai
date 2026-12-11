import {
  type AgentComponent,
  AgentComponentKind,
  type AgentComponentListResponse,
} from "@repo/api/src/types/agent-component";
import {
  invocationsDerivation,
  type SummaryAggregate,
} from "@repo/api/src/utils/agent-component-summary-aggregate";
import { LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import { AGENT_COMPONENT_AUTHORS_LABEL } from "@repo/app/agents/lib/agent-component-authors";
import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { makeComponent } from "../agent-component-fixtures";
import { AgentsSummaryCards } from "../agents-summary-cards";
import { TestAgentsList } from "./agents-list-test-harness";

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
    id: "uuid-skill-1",
    name: "Python Expert Skill",
    kind: AgentComponentKind.Skill,
  }),
];

const SUMMARY_CARD_LABELS = [
  "Components",
  "Invocations",
  LOC_PER_DOLLAR_LABEL,
  AGENT_COMPONENT_AUTHORS_LABEL,
] as const;

function testDataSource(items: AgentComponent[]): AgentComponentsDataSource {
  return {
    scope: "test",
    honorsDateWindow: false,
    list: () =>
      Promise.resolve({
        items,
        total: items.length,
      } satisfies AgentComponentListResponse),
    detail: () => Promise.reject(new Error("detail unused in summary tests")),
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

describe("AgentsListSurfaceV2 summary cards (FEA-3985)", () => {
  it("renders every summary KPI card this path can compute", async () => {
    render(
      <Wrapper dataSource={testDataSource(FIXTURE)}>
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("My Orchestrator Agent");
    for (const label of SUMMARY_CARD_LABELS) {
      expect(
        screen.getByRole("button", { name: `About ${label}` })
      ).toBeInTheDocument();
    }
    expect(
      screen
        .getByRole("button", { name: `About ${LOC_PER_DOLLAR_LABEL}` })
        .closest("[data-slot='card']")
    ).toHaveTextContent(KPI_NO_VALUE);
  });

  it("hides the LOC/$ card when every component is a non-verifiable kind", async () => {
    render(
      <Wrapper
        dataSource={testDataSource([
          makeComponent({
            id: "uuid-mcp-1",
            name: "Some MCP Tool",
            kind: AgentComponentKind.Mcp,
            locPerDollar: null,
          }),
          makeComponent({
            id: "uuid-tool-1",
            name: "Grep",
            kind: AgentComponentKind.Tool,
            locPerDollar: null,
          }),
        ])}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("Some MCP Tool");
    expect(
      screen.getByRole("button", {
        name: `About ${AGENT_COMPONENT_AUTHORS_LABEL}`,
      })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "About LOC / $" })
    ).not.toBeInTheDocument();
  });
});

describe("AgentsListSurfaceV2 summary card population disclosure (ISS-5005)", () => {
  const PLUGIN_AND_CHILDREN: AgentComponent[] = [
    makeComponent({
      id: "uuid-plugin-1",
      name: "PR Review Toolkit",
      kind: AgentComponentKind.Plugin,
      invocations: 500,
      packIds: ["pr-review-toolkit"],
    }),
    makeComponent({
      id: "uuid-skill-cr",
      name: "Code Review Skill",
      kind: AgentComponentKind.Skill,
      invocations: 300,
      packIds: ["pr-review-toolkit"],
    }),
    makeComponent({
      id: "uuid-cmd-commit",
      name: "Commit Command",
      kind: AgentComponentKind.Command,
      invocations: 200,
      packIds: ["pr-review-toolkit"],
    }),
  ];

  function invocationsCardText() {
    return screen
      .getByRole("button", { name: "About Invocations" })
      .closest("[data-slot='card']");
  }

  it("counts a plugin's invocations once when the dedupe flag is on", async () => {
    render(
      <Wrapper
        dataSource={testDataSource(PLUGIN_AND_CHILDREN)}
        enabledFlags={[]}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("PR Review Toolkit");
    const card = invocationsCardText();
    expect(card).toHaveTextContent("500");
    expect(card).not.toHaveTextContent("1,000");
  });

  it("still counts plugin rollups when no child row represents them", async () => {
    render(
      <Wrapper
        dataSource={testDataSource([
          makeComponent({
            id: "uuid-plugin-only",
            name: "PR Review Toolkit",
            kind: AgentComponentKind.Plugin,
            invocations: 500,
            packIds: ["pr-review-toolkit"],
          }),
        ])}
        enabledFlags={[]}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("PR Review Toolkit");
    expect(invocationsCardText()).toHaveTextContent("500");
  });

  async function invocationsInfoText(): Promise<string> {
    const trigger = screen.getByRole("button", { name: "About Invocations" });
    fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
    const dialog = await screen.findByRole("dialog", {
      name: "About Invocations",
    });
    return dialog.textContent ?? "";
  }

  it("says plugin rollups are excluded when the dedupe flag is on", async () => {
    render(
      <Wrapper
        dataSource={testDataSource(PLUGIN_AND_CHILDREN)}
        enabledFlags={[]}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("PR Review Toolkit");
    expect(invocationsCardText()).toHaveTextContent("500");
    expect(await invocationsInfoText()).toContain(
      invocationsDerivation(true).explain(true).how
    );
  });

  const LEGACY_PLUGIN_AND_UNRELATED_CHILD: AgentComponent[] = [
    makeComponent({
      id: "uuid-plugin-legacy",
      name: "Legacy Toolkit",
      kind: AgentComponentKind.Plugin,
      invocations: 500,
    }),
    makeComponent({
      id: "uuid-skill-unrelated",
      name: "Unrelated Skill",
      kind: AgentComponentKind.Skill,
      invocations: 300,
    }),
  ];

  it("says the total may be missing calls when a legacy plugin's rollup is dropped", async () => {
    render(
      <Wrapper
        dataSource={testDataSource(LEGACY_PLUGIN_AND_UNRELATED_CHILD)}
        enabledFlags={[]}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("Legacy Toolkit");
    const card = invocationsCardText();
    expect(card).toHaveTextContent("300");
    expect(card).not.toHaveTextContent("800");
    expect(card).toHaveTextContent("some calls may be missing");
    const infoText = await invocationsInfoText();
    expect(infoText).toContain(invocationsDerivation(true).explain(false).how);
    expect(infoText).not.toContain(
      invocationsDerivation(true).explain(true).how
    );
  });
});

describe("LOC/$ caption (ISS-5005 disclosure)", () => {
  function aggregateWith(
    locPerDollar: number | null,
    locPerDollarSampleSize: number
  ): SummaryAggregate {
    return {
      components: 2133,
      invocations: 0,
      locPerDollar,
      locPerDollarSampleSize,
      collaborators: 0,
      hasVerifiableLocPerDollar: true,
      invocationsExact: true,
      invocationsPluginCoverage: new Map(),
    };
  }

  function locPerDollarCardOf(current: SummaryAggregate) {
    render(
      <AgentsSummaryCards current={current} isError={false} isLoading={false} />
    );
    return screen
      .getByRole("button", { name: "About LOC / $" })
      .closest("[data-slot='card']");
  }

  it("names the folded sample, not the whole population", () => {
    const card = locPerDollarCardOf(aggregateWith(30.26, 23));

    expect(card).toHaveTextContent("across 23 components");
    expect(card).not.toHaveTextContent("across 2133 components");
  });

  it("states a single-component sample in the singular", () => {
    const card = locPerDollarCardOf(aggregateWith(12, 1));

    expect(card).toHaveTextContent("across 1 component");
    expect(card).not.toHaveTextContent("across 1 components");
  });

  it("says 'across', never 'avg across'", () => {
    expect(locPerDollarCardOf(aggregateWith(30, 5))).not.toHaveTextContent(
      "avg across"
    );
  });
});
