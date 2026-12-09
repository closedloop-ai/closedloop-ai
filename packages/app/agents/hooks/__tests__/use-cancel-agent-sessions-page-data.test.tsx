import type { AgentSessionsPageData } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { act, render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type { AgentSessionsDataSource } from "../../data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "../../data-source/provider";
import {
  useAgentSessionsPageData,
  useCancelAgentSessionsPageData,
} from "../use-agent-sessions";

const FILTERS = { limit: 25, offset: 0 } as const;

const EMPTY_PAGE_DATA: AgentSessionsPageData = {
  list: {
    items: [],
    total: 0,
    viewerScope: AgentSessionViewerScope.Self,
  },
};

function wedgingSource(): {
  dataSource: AgentSessionsDataSource;
  calls: number[];
  releaseSecond: () => void;
} {
  const calls: number[] = [];
  let releaseSecond: () => void = () => {};
  const dataSource: AgentSessionsDataSource = {
    scope: "wedged",
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: () => Promise.reject(new Error("list unused")),
    detail: () => Promise.reject(new Error("detail unused")),
    usage: () => Promise.reject(new Error("usage unused")),
    analytics: () => Promise.reject(new Error("analytics unused")),
    pageData: () => {
      calls.push(calls.length + 1);
      if (calls.length === 1) {
        return new Promise<AgentSessionsPageData>(() => undefined);
      }
      return new Promise<AgentSessionsPageData>((resolve) => {
        releaseSecond = () => resolve(EMPTY_PAGE_DATA);
      });
    },
  };
  return { calls, dataSource, releaseSecond: () => releaseSecond() };
}

describe("useCancelAgentSessionsPageData", () => {
  it("lets a refetch start a NEW read after a first one that never answered", async () => {
    const source = wedgingSource();
    let retry: () => Promise<unknown> = () => Promise.resolve();
    let settled = false;

    function Probe() {
      const query = useAgentSessionsPageData(FILTERS);
      const cancel = useCancelAgentSessionsPageData(FILTERS);
      retry = () => {
        cancel();
        return query.refetch();
      };
      return null;
    }

    render(
      <AppCoreStoryProviders>
        <AgentSessionsDataSourceProvider dataSource={source.dataSource}>
          <Probe />
        </AgentSessionsDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() => expect(source.calls).toEqual([1]));

    await act(async () => {
      retry().then(() => {
        settled = true;
      });
      await Promise.resolve();
    });

    await waitFor(() => expect(source.calls).toEqual([1, 2]));
    expect(settled).toBe(false);

    await act(async () => {
      source.releaseSecond();
      await Promise.resolve();
    });
    await waitFor(() => expect(settled).toBe(true));
  });

  it("cancels only the exact key, leaving another scope's read alone", async () => {
    const wedged = wedgingSource();
    const otherCalls: string[] = [];
    const otherSource: AgentSessionsDataSource = {
      ...wedged.dataSource,
      scope: "other",
      pageData: () => {
        otherCalls.push("pageData");
        return new Promise<AgentSessionsPageData>(() => undefined);
      },
    };
    let cancelWedged: () => void = () => undefined;

    function Probe() {
      useAgentSessionsPageData(FILTERS);
      cancelWedged = useCancelAgentSessionsPageData(FILTERS);
      return null;
    }
    function OtherProbe() {
      const query = useAgentSessionsPageData(FILTERS);
      return <span data-testid="other-status">{query.fetchStatus}</span>;
    }

    const view = render(
      <AppCoreStoryProviders>
        <AgentSessionsDataSourceProvider dataSource={wedged.dataSource}>
          <Probe />
        </AgentSessionsDataSourceProvider>
        <AgentSessionsDataSourceProvider dataSource={otherSource}>
          <OtherProbe />
        </AgentSessionsDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() => expect(otherCalls).toEqual(["pageData"]));
    expect(view.getByTestId("other-status")).toHaveTextContent("fetching");

    await act(async () => {
      cancelWedged();
      await Promise.resolve();
    });

    expect(view.getByTestId("other-status")).toHaveTextContent("fetching");
  });
});
