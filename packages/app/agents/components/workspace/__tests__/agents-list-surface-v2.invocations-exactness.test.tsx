import {
  type AgentComponent,
  AgentComponentKind,
} from "@repo/api/src/types/agent-component";
import { INVOCATIONS_DELTA_NOT_COMPARABLE } from "@repo/api/src/utils/agent-component-summary-aggregate";
import {
  makeComponent,
  periodOverPeriodDataSource,
} from "@repo/app/agents/components/workspace/agent-component-fixtures";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { TestAgentsList } from "./agents-list-test-harness";

const RE_PLUS_100_PCT = /\+100%/;
const RE_ANY_PCT_CHIP = /[+-]\d+%/;
const RE_LAST_60_DAYS = /last 60 days/i;

function Wrapper({
  children,
  dataSource,
}: {
  children: ReactNode;
  dataSource: AgentComponentsDataSource;
}) {
  return (
    <AppCoreStoryProviders enabledFlags={[]}>
      <AgentComponentsDataSourceProvider dataSource={dataSource}>
        {children}
      </AgentComponentsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

function invocationsCard(): HTMLElement {
  const card = screen
    .getByRole("button", { name: "About Invocations" })
    .closest("[data-slot='card']");
  if (!(card instanceof HTMLElement)) {
    throw new Error("Could not find the Invocations summary card");
  }
  return card;
}

function currentPlugin(packIds: string[] | undefined): AgentComponent {
  return makeComponent({
    id: "cur-plugin",
    slug: "plugin::current",
    name: "Current Plugin",
    kind: AgentComponentKind.Plugin,
    invocations: 500,
    ...(packIds ? { packIds } : {}),
  });
}

function currentSkill(packIds: string[] | undefined): AgentComponent {
  return makeComponent({
    id: "cur-skill",
    slug: "skill::current",
    name: "Current Skill",
    kind: AgentComponentKind.Skill,
    invocations: 300,
    ...(packIds ? { packIds } : {}),
  });
}

const PREVIOUS_WINDOW: AgentComponent[] = [
  makeComponent({
    id: "prev-plugin",
    slug: "plugin::previous",
    name: "Prev Plugin",
    kind: AgentComponentKind.Plugin,
    invocations: 400,
    packIds: ["prev-pack"],
  }),
];

async function selectBoundedWindow(): Promise<void> {
  const user = userEvent.setup();
  await screen.findByText("Current Plugin");
  await user.click(screen.getByRole("radio", { name: RE_LAST_60_DAYS }));
}

describe("AgentsListSurfaceV2 Invocations delta under mixed exactness (ISS-6205)", () => {
  it("renders the Invocations delta when BOTH windows were counted exactly", async () => {
    render(
      <Wrapper
        dataSource={periodOverPeriodDataSource(
          [currentPlugin(["cur-pack"]), currentSkill(["other-pack"])],
          PREVIOUS_WINDOW
        )}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await selectBoundedWindow();

    await waitFor(() => {
      expect(invocationsCard()).toHaveTextContent(RE_PLUS_100_PCT);
    });
    expect(invocationsCard()).toHaveTextContent("800");
  });

  it("suppresses the Invocations delta when only the current window is inexact", async () => {
    render(
      <Wrapper
        dataSource={periodOverPeriodDataSource(
          [currentPlugin(undefined), currentSkill(undefined)],
          PREVIOUS_WINDOW
        )}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await selectBoundedWindow();

    await waitFor(() => {
      expect(invocationsCard()).toHaveTextContent("some calls may be missing");
    });
    expect(invocationsCard()).toHaveTextContent("300");
    expect(invocationsCard()).not.toHaveTextContent(RE_ANY_PCT_CHIP);
    expect(invocationsCard()).toHaveTextContent(
      INVOCATIONS_DELTA_NOT_COMPARABLE
    );
  });

  it("suppresses the Invocations delta when the same plugin was covered differently in each window", async () => {
    render(
      <Wrapper
        dataSource={periodOverPeriodDataSource(
          [
            SHARED_PLUGIN_CURRENT,
            makeComponent({
              id: "cur-shared-child",
              slug: "skill::shared-child",
              name: "Current Child",
              kind: AgentComponentKind.Skill,
              invocations: 300,
              packIds: [SHARED_PACK_ID],
            }),
          ],
          [SHARED_PLUGIN_PREVIOUS]
        )}
      >
        <TestAgentsList />
      </Wrapper>
    );

    await selectBoundedWindow();

    await waitFor(() => {
      expect(invocationsCard()).toHaveTextContent(
        INVOCATIONS_DELTA_NOT_COMPARABLE
      );
    });
    expect(invocationsCard()).not.toHaveTextContent(
      "some calls may be missing"
    );
    expect(invocationsCard()).toHaveTextContent("300");
    expect(invocationsCard()).not.toHaveTextContent(RE_ANY_PCT_CHIP);
  });
});

const SHARED_PACK_ID = "shared-pack";

const SHARED_PLUGIN_CURRENT: AgentComponent = makeComponent({
  id: "cur-shared-plugin",
  slug: "plugin::shared",
  name: "Current Plugin",
  kind: AgentComponentKind.Plugin,
  invocations: 500,
  packIds: [SHARED_PACK_ID],
});

const SHARED_PLUGIN_PREVIOUS: AgentComponent = makeComponent({
  id: "prev-shared-plugin",
  slug: "plugin::shared",
  name: "Prev Plugin",
  kind: AgentComponentKind.Plugin,
  invocations: 400,
  packIds: [SHARED_PACK_ID],
});
