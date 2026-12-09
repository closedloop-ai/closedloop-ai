import {
  AgentComponentKind,
  type AgentComponentListResponse,
} from "@repo/api/src/types/agent-component";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { makeComponent } from "../agent-component-fixtures";
import { TestAgentsList } from "./agents-list-test-harness";

const RE_NO_PLUGINS_INSTALLED = /no plugins installed\./i;
const RE_NO_PLUGINS_USED_60 = /no plugins used in the last 60 days\./i;
const RE_PLUGINS_TAB = /plugins/i;
const RE_LAST_60_DAYS = /last 60 days/i;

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

describe("AgentsListSurfaceV2 — honest Plugins empty state (FEA-4086)", () => {
  it("words a WINDOWED empty Plugins tab as usage, not 'installed' (window emptied it)", async () => {
    const user = userEvent.setup();
    const allTime = [
      makeComponent({
        id: "uuid-plug-1",
        slug: "plugin::uuid-plug-1",
        name: "Installed Pack",
        kind: AgentComponentKind.Plugin,
      }),
    ];
    const dataSource: AgentComponentsDataSource = {
      scope: "agent-components:http",
      honorsDateWindow: true,
      list: (filters) =>
        Promise.resolve({
          items: typeof filters.startDate === "string" ? [] : allTime,
          total: 0,
        } satisfies AgentComponentListResponse),
      detail: () => Promise.reject(new Error("detail unused in list tests")),
    };

    render(
      <Wrapper dataSource={dataSource}>
        <TestAgentsList />
      </Wrapper>
    );

    await user.click(screen.getByRole("radio", { name: RE_PLUGINS_TAB }));
    await screen.findByText("Installed Pack");

    await user.click(screen.getByRole("radio", { name: RE_LAST_60_DAYS }));
    await waitFor(() => {
      expect(screen.getByText(RE_NO_PLUGINS_USED_60)).toBeInTheDocument();
    });
    expect(screen.queryByText(RE_NO_PLUGINS_INSTALLED)).not.toBeInTheDocument();
  });
});
