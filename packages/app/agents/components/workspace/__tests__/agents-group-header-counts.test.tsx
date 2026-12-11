import {
  type AgentComponent,
  AgentComponentKind,
  type AgentComponentListResponse,
} from "@repo/api/src/types/agent-component";
import { AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { render, screen } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { makeComponent } from "../agent-component-fixtures";
import { groupAgentsListBy, TestAgentsList } from "./agents-list-test-harness";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const HONESTY_FLAGS = [AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY] as const;

const GROUP_BY_TYPE_OPTION = "Type";

const COMMANDS_HEADER = "Commands";
const COMMANDS_HEADER_WITH_PAGE_COUNT = "Commands1";
const ABSENT_KIND_HEADER = "Workflows";
const ABSENT_KIND_HEADER_WITH_PAGE_COUNT = `${ABSENT_KIND_HEADER}0`;

const ONE_COMMAND: AgentComponent[] = [
  makeComponent({
    id: "uuid-cmd-1",
    name: "Code Review Command",
    kind: AgentComponentKind.Command,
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

function Wrapper({
  children,
  enabledFlags,
}: {
  children: ReactNode;
  enabledFlags?: readonly string[];
}) {
  return (
    <AppCoreStoryProviders enabledFlags={enabledFlags}>
      <AgentComponentsDataSourceProvider
        dataSource={testDataSource(ONE_COMMAND)}
      >
        {children}
      </AgentComponentsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

async function groupByType(user: UserEvent) {
  await screen.findAllByText("Code Review Command");
  await groupAgentsListBy(user, GROUP_BY_TYPE_OPTION);
}

describe("ISS-5527 — page-scoped group headers", () => {
  it("names the kind without reporting the page slice as its size", async () => {
    const user = userEvent.setup();
    render(
      <Wrapper enabledFlags={HONESTY_FLAGS}>
        <TestAgentsList />
      </Wrapper>
    );
    await groupByType(user);

    expect(
      await screen.findByRole("button", { name: COMMANDS_HEADER })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: COMMANDS_HEADER_WITH_PAGE_COUNT })
    ).toBeNull();
  });

  it("drops the header for a kind that put no row on this page", async () => {
    const user = userEvent.setup();
    render(
      <Wrapper enabledFlags={HONESTY_FLAGS}>
        <TestAgentsList />
      </Wrapper>
    );
    await groupByType(user);

    await screen.findByRole("button", { name: COMMANDS_HEADER });
    expect(
      screen.queryByRole("button", { name: ABSENT_KIND_HEADER })
    ).toBeNull();
  });

  it("keeps both page-scoped counts and empty kind headers while the gate is closed", async () => {
    const user = userEvent.setup();
    render(
      <Wrapper>
        <TestAgentsList />
      </Wrapper>
    );
    await groupByType(user);

    expect(
      await screen.findByRole("button", {
        name: COMMANDS_HEADER_WITH_PAGE_COUNT,
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: ABSENT_KIND_HEADER_WITH_PAGE_COUNT })
    ).toBeInTheDocument();
  });
});
