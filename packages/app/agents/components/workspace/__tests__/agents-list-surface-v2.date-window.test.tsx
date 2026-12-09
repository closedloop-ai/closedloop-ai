import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import {
  FIXTURE_COMPONENTS,
  AGENT_COMPONENTS_HTTP_SCOPE as HTTP_SCOPE,
  makeComponent,
  periodOverPeriodDataSource,
} from "@repo/app/agents/components/workspace/agent-component-fixtures";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  TestAgentsList,
  testDataSource,
  Wrapper,
} from "./agents-list-test-harness";

const RE_LAST_60_DAYS = /last 60 days/i;
const RE_AGENTS_TAB = /agents/i;
const RE_PLUS_100_PCT = /\+100%/;
const RE_MINUS_50_PCT = /-50%/;
const RE_ANY_PCT_CHIP = /[+-]\d+%/;

describe("AgentsListSurfaceV2 period-over-period delta", () => {
  it("renders a period-over-period delta chip with the right sign when a window is selected", async () => {
    const user = userEvent.setup();
    const current = [
      makeComponent({
        id: "cur-1",
        name: "Current A",
        invocations: 20,
        collaborators: ["alice"],
      }),
      makeComponent({
        id: "cur-2",
        name: "Current B",
        invocations: 10,
        collaborators: ["bob"],
      }),
    ];
    const previous = [
      makeComponent({
        id: "prev-1",
        name: "Prev A",
        invocations: 15,
        collaborators: ["alice"],
      }),
    ];

    render(
      <Wrapper dataSource={periodOverPeriodDataSource(current, previous)}>
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("Current A");
    await user.click(screen.getByRole("radio", { name: RE_LAST_60_DAYS }));

    await waitFor(() => {
      expect(screen.getAllByText(RE_PLUS_100_PCT).length).toBeGreaterThan(0);
    });
  });

  it("renders a NEGATIVE delta when the current window shrank vs the prior period", async () => {
    const user = userEvent.setup();
    const current = [
      makeComponent({ id: "cur-1", name: "Current A", invocations: 10 }),
    ];
    const previous = [
      makeComponent({ id: "prev-1", name: "Prev A", invocations: 20 }),
    ];

    render(
      <Wrapper dataSource={periodOverPeriodDataSource(current, previous)}>
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("Current A");
    await user.click(screen.getByRole("radio", { name: RE_LAST_60_DAYS }));

    await waitFor(() => {
      expect(screen.getAllByText(RE_MINUS_50_PCT).length).toBeGreaterThan(0);
    });
  });

  it("shows NO delta chip for the All window (no prior period to compare)", async () => {
    render(
      <Wrapper
        dataSource={testDataSource(
          FIXTURE_COMPONENTS,
          undefined,
          HTTP_SCOPE,
          true
        )}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("My Orchestrator Agent");
    expect(screen.queryByText(RE_ANY_PCT_CHIP)).not.toBeInTheDocument();
  });

  it("suppresses the delta on a source that does NOT honor the date window", async () => {
    const user = userEvent.setup();
    const current = [
      makeComponent({ id: "cap-cur", name: "Capability A", invocations: 10 }),
    ];
    const previous = [
      makeComponent({ id: "cap-prev", name: "Capability A", invocations: 20 }),
    ];

    render(
      <Wrapper
        dataSource={periodOverPeriodDataSource(current, previous, {
          honorsDateWindow: false,
        })}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("Capability A");
    await user.click(screen.getByRole("radio", { name: RE_LAST_60_DAYS }));

    await waitFor(() => {
      expect(screen.getByText("Capability A")).toBeInTheDocument();
    });
    expect(screen.queryByText(RE_ANY_PCT_CHIP)).not.toBeInTheDocument();
  });

  it("renders the delta on those SAME populations once the source declares it honors the window", async () => {
    const user = userEvent.setup();
    const current = [
      makeComponent({ id: "cap-cur", name: "Capability A", invocations: 10 }),
    ];
    const previous = [
      makeComponent({ id: "cap-prev", name: "Capability A", invocations: 20 }),
    ];

    render(
      <Wrapper
        dataSource={periodOverPeriodDataSource(current, previous, {
          honorsDateWindow: true,
        })}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("Capability A");
    await user.click(screen.getByRole("radio", { name: RE_LAST_60_DAYS }));

    await waitFor(() => {
      expect(screen.getAllByText(RE_MINUS_50_PCT).length).toBeGreaterThan(0);
    });
  });

  it("facet-filters the PREVIOUS window the same way as the current before computing the delta", async () => {
    const user = userEvent.setup();
    const current = [
      makeComponent({
        id: "cur-sub",
        name: "Current Subagent",
        kind: AgentComponentKind.Subagent,
        invocations: 10,
      }),
    ];
    const previous = [
      makeComponent({
        id: "prev-sub",
        name: "Prev Subagent",
        kind: AgentComponentKind.Subagent,
        invocations: 20,
      }),
      makeComponent({
        id: "prev-cmd",
        name: "Prev Command",
        kind: AgentComponentKind.Command,
        invocations: 30,
      }),
    ];

    render(
      <Wrapper dataSource={periodOverPeriodDataSource(current, previous)}>
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText("Current Subagent");
    await user.click(screen.getByRole("radio", { name: RE_AGENTS_TAB }));
    await user.click(screen.getByRole("radio", { name: RE_LAST_60_DAYS }));

    await waitFor(() => {
      expect(screen.getAllByText(RE_MINUS_50_PCT).length).toBeGreaterThan(0);
    });
  });
});
