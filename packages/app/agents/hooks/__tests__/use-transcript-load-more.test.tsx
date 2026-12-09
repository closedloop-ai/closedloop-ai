import type { AgentSessionEventsPage } from "@repo/api/src/types/agent-session-events-page";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { createAgentSessionDetailFixture } from "../../components/detail/agent-session-detail-fixtures";
import type { AgentSessionsDataSource } from "../../data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "../../data-source/provider";
import { buildTurnItemsFromEventUnion } from "../../lib/session-event-union-turn-items";
import { MAIN_TRANSCRIPT_FILE_KEY } from "../../lib/session-transcript-href";
import { useTranscriptLoadMore } from "../use-transcript-load-more";

vi.mock("../../lib/session-event-union-turn-items", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../lib/session-event-union-turn-items")
    >();
  return {
    ...actual,
    buildTurnItemsFromEventUnion: vi.fn(actual.buildTurnItemsFromEventUnion),
  };
});

const PAGE_COUNT = 10;
const CONTEXT = {
  harness: "codex",
  primaryModel: null,
  humanActor: { name: null, color: "hsl(210 65% 45%)" },
};

describe("useTranscriptLoadMore projection (ISS-14591)", () => {
  it("projects a ten-page walk at 1, 2, 4 and 8 pages and once at the end, not per page", async () => {
    const eventsPage = vi.fn(
      (request: { cursor?: string }): Promise<AgentSessionEventsPage> => {
        const index = Number(request.cursor?.split(":")[1] ?? 0);
        const tokenEventCostBuckets = [{ tMs: index, costUsd: 0.01 }];
        return Promise.resolve(
          index + 1 < PAGE_COUNT
            ? {
                events: [],
                tokenEventCostBuckets,
                nextCursor: `page:${index + 1}`,
              }
            : { events: [], tokenEventCostBuckets }
        );
      }
    );
    const session = createAgentSessionDetailFixture({ eventsTruncated: true });
    const projection = vi.mocked(buildTurnItemsFromEventUnion);
    projection.mockClear();

    const { result } = renderHook(
      () =>
        useTranscriptLoadMore({
          session,
          fileKey: MAIN_TRANSCRIPT_FILE_KEY,
          projectionRendered: true,
          context: CONTEXT,
        }),
      { wrapper: wrapperFor(sourceWith(eventsPage)) }
    );

    await waitFor(() => expect(result.current.control?.hasMore).toBe(false));
    await waitFor(() =>
      expect(projection.mock.calls.at(-1)?.[0].eventsTruncated).toBeUndefined()
    );
    expect(eventsPage).toHaveBeenCalledTimes(PAGE_COUNT);
    expect(
      projection.mock.calls.map(([input]) => [
        input.pageTokenEventCostBuckets?.length,
        input.eventsTruncated ?? false,
      ])
    ).toEqual([
      [1, true],
      [2, true],
      [4, true],
      [8, true],
      [PAGE_COUNT, false],
    ]);
  });
});

function sourceWith(
  eventsPage: AgentSessionsDataSource["eventsPage"]
): AgentSessionsDataSource {
  return {
    scope: "source",
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: vi.fn().mockRejectedValue(new Error("list unused")),
    detail: vi.fn().mockRejectedValue(new Error("detail unused")),
    usage: vi.fn().mockRejectedValue(new Error("usage unused")),
    analytics: vi.fn().mockRejectedValue(new Error("analytics unused")),
    pageData: vi.fn().mockRejectedValue(new Error("pageData unused")),
    eventsPage,
  };
}

function wrapperFor(dataSource: AgentSessionsDataSource) {
  return ({ children }: { children: ReactNode }) => (
    <AppCoreStoryProviders>
      <AgentSessionsDataSourceProvider dataSource={dataSource}>
        {children}
      </AgentSessionsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}
