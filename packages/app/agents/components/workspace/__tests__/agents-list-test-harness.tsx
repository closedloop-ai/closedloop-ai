import type {
  AgentComponent,
  AgentComponentListResponse,
  AgentComponentQueryFilters,
} from "@repo/api/src/types/agent-component";
import { FIXTURE_COMPONENTS } from "@repo/app/agents/components/workspace/agent-component-fixtures";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { screen } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { AGENTS_REMEMBERED_VIEW } from "../../../lib/agents-remembered-view";
import { AgentsListSurfaceV2 } from "../agents-list-surface-v2";
import type { AgentsListSurfaceV2Props } from "../agents-list-surface-v2-props";

export function testDataSource(
  items: AgentComponent[] = FIXTURE_COMPONENTS,
  onList?: (filters: AgentComponentQueryFilters) => void,
  scope = "test",
  honorsDateWindow = false
): AgentComponentsDataSource {
  return {
    scope,
    honorsDateWindow,
    list: (filters) => {
      onList?.(filters);
      return Promise.resolve({
        items,
        total: items.length,
      } satisfies AgentComponentListResponse);
    },
    detail: () => Promise.reject(new Error("detail unused in list tests")),
  };
}

export function Wrapper({
  children,
  dataSource,
  enabledFlags,
}: {
  children: ReactNode;
  dataSource: AgentComponentsDataSource;
  enabledFlags?: readonly string[];
}) {
  const [navigation] = useState(() =>
    createMemoryNavigation({
      initialPath: AGENTS_REMEMBERED_VIEW.route,
      orgSlug: "org-test",
    })
  );
  return (
    <AppCoreStoryProviders
      enabledFlags={enabledFlags}
      navigationAdapter={navigation.adapter}
    >
      <AgentComponentsDataSourceProvider dataSource={dataSource}>
        {children}
      </AgentComponentsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

let testPersistKeySeq = 0;

const testComponentHref = (item: AgentComponent) => `/agents/${item.id}`;

export function TestAgentsList({
  getComponentHref = testComponentHref,
  persistKey,
}: Partial<AgentsListSurfaceV2Props>) {
  const [ownKey] = useState(() => {
    testPersistKeySeq += 1;
    return `agents:test-${String(testPersistKeySeq)}`;
  });
  return (
    <AgentsListSurfaceV2
      getComponentHref={getComponentHref}
      persistKey={persistKey ?? ownKey}
    />
  );
}

export async function groupAgentsListBy(
  user: UserEvent,
  label: string
): Promise<void> {
  await user.click(screen.getByRole("button", { name: GROUP_MENU_TRIGGER }));
  await user.click(
    await screen.findByRole("combobox", { name: GROUP_FIELD_PICKER })
  );
  await user.click(await screen.findByRole("option", { name: label }));
  await user.keyboard("{Escape}");
}

const GROUP_MENU_TRIGGER = "Group";
const GROUP_FIELD_PICKER = "Primary grouping field";
