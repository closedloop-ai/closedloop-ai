import {
  type AgentComponent,
  AgentComponentKind,
  type AgentComponentListResponse,
} from "@repo/api/src/types/agent-component";
import { makeComponent } from "@repo/app/agents/components/workspace/agent-component-fixtures";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { TestAgentsList } from "./agents-list-test-harness";

const ZERO_USE_INTERNAL_NAME = "_add_comment_to_issue";
const MOST_USED_NAME = "Alpha Retrieval Agent";
const MIDDLE_NAME = "Beta Formatting Skill";

const FIXTURE: AgentComponent[] = [
  makeComponent({
    id: "uuid-internal-zero",
    name: ZERO_USE_INTERNAL_NAME,
    kind: AgentComponentKind.Tool,
    invocations: 0,
    sessions: 0,
  }),
  makeComponent({
    id: "uuid-most-used",
    name: MOST_USED_NAME,
    kind: AgentComponentKind.Subagent,
    invocations: 900,
    sessions: 120,
  }),
  makeComponent({
    id: "uuid-mid",
    name: MIDDLE_NAME,
    kind: AgentComponentKind.Skill,
    invocations: 40,
    sessions: 6,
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
    detail: () =>
      Promise.reject(new Error("detail unused in default-sort tests")),
  };
}

function Wrapper({
  children,
  dataSource,
  enabledFlags,
}: {
  children: ReactNode;
  dataSource: AgentComponentsDataSource;
  enabledFlags: readonly string[];
}) {
  return (
    <AppCoreStoryProviders enabledFlags={enabledFlags}>
      <AgentComponentsDataSourceProvider dataSource={dataSource}>
        {children}
      </AgentComponentsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

function renderedRowNames(): string[] {
  const rows = Array.from(
    document.querySelectorAll<HTMLElement>(".group.grid")
  );
  const names: string[] = [];
  for (const row of rows) {
    for (const candidate of [
      ZERO_USE_INTERNAL_NAME,
      MIDDLE_NAME,
      MOST_USED_NAME,
    ]) {
      if (row.textContent?.includes(candidate)) {
        names.push(candidate);
        break;
      }
    }
  }
  return names;
}

afterEach(() => {
  globalThis.localStorage.clear();
});

describe("AgentsListSurfaceV2 default sort order (ISS-5005)", () => {
  it("leads with the most-invoked component when the usage default sort is enabled", async () => {
    render(
      <Wrapper dataSource={testDataSource(FIXTURE)} enabledFlags={[]}>
        <TestAgentsList />
      </Wrapper>
    );

    await screen.findByText(MOST_USED_NAME);

    expect(renderedRowNames()).toEqual([
      MOST_USED_NAME,
      MIDDLE_NAME,
      ZERO_USE_INTERNAL_NAME,
    ]);
  });
});
