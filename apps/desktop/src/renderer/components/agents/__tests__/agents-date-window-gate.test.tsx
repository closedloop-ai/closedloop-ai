import type { AgentComponentsDataSource } from "@repo/app/agents/data-source/agent-components-data-source";
import {
  AgentComponentsDataSourceProvider,
  useAgentComponentsDataSource,
} from "@repo/app/agents/data-source/provider";
import { AGENTS_LOCAL_DATE_WINDOW_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { DesktopAgentsDateWindowGate } from "../agents-date-window-gate";

function localSource(): AgentComponentsDataSource {
  return {
    scope: "agent-components:local",
    honorsDateWindow: true,
    list: () => Promise.resolve({ items: [], total: 0, hasMore: false }),
    detail: () => Promise.reject(new Error("detail unused")),
    subscribe: () => () => undefined,
  };
}

function renderGate(
  source: AgentComponentsDataSource,
  enabledFlags: readonly string[]
) {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AppCoreStoryProviders enabledFlags={enabledFlags}>
        <AgentComponentsDataSourceProvider dataSource={source}>
          <DesktopAgentsDateWindowGate>{children}</DesktopAgentsDateWindowGate>
        </AgentComponentsDataSourceProvider>
      </AppCoreStoryProviders>
    );
  }
  return renderHook(() => useAgentComponentsDataSource(), { wrapper: Wrapper });
}

describe("DesktopAgentsDateWindowGate", () => {
  it("WITHHOLDS the capability from the shared list while the flag is off", () => {
    const source = localSource();

    const gated = renderGate(source, []);

    expect(gated.result.current.honorsDateWindow).toBe(false);
    expect(gated.result.current.scope).toBe(source.scope);
    expect(gated.result.current.list).toBe(source.list);
    expect(gated.result.current.subscribe).toBe(source.subscribe);
  });

  it("PASSES the capability through once the flag is on", () => {
    const source = localSource();

    const opened = renderGate(source, [
      AGENTS_LOCAL_DATE_WINDOW_FEATURE_FLAG_KEY,
    ]);

    expect(opened.result.current.honorsDateWindow).toBe(true);
    expect(opened.result.current).toBe(source);
  });

  it("reads the flag key the shared web surface reads, not a desktop alias", () => {
    const gated = renderGate(localSource(), ["some-other-flag"]);

    expect(gated.result.current.honorsDateWindow).toBe(false);
  });
});
