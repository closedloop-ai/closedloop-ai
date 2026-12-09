import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import {
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import { TABLE_GROUP_PARAM } from "@repo/app/shared/lib/table-group-view-params";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sessionListResponse } from "../stories/surfaces-v2/fixtures/live-app-fixtures";
import {
  expectLoadingOnlyUnder,
  groupedPath,
  heldNextPageList,
} from "../stories/surfaces-v2/fixtures/sessions-held-page-fixtures";
import { sessionsListFixtureBody } from "../stories/surfaces-v2/fixtures/sessions-keyset-fixtures";
import { sessionsListRowsFixture } from "../stories/surfaces-v2/fixtures/sessions-list-fixtures";

const PAGED = new URLSearchParams({
  pageMode: ListPageMode.Keyset,
  groupKey: "g1",
}).toString();

function read(route: FixtureRoute, query: string) {
  return route.respond({
    body: undefined,
    method: "GET",
    pathname: route.path,
    search: `?${query}`,
    searchParams: new URLSearchParams(query),
  });
}

function itemsOf(value: unknown): unknown[] {
  return (value as { items: unknown[] }).items;
}

describe("groupedPath", () => {
  it("appends one group param per column, in order", () => {
    expect(groupedPath("/sessions", ["a", "b"])).toBe(
      `/sessions?${TABLE_GROUP_PARAM}=a&${TABLE_GROUP_PARAM}=b`
    );
    expect(groupedPath("/sessions", [])).toBe("/sessions?");
  });
});

describe("heldNextPageList", () => {
  it("holds the first page to one row with a cursor promising more", () => {
    const page = read(heldNextPageList("g1"), PAGED) as {
      items: unknown[];
      hasMore: boolean;
      nextCursor: string;
    };
    expect(page.items).toHaveLength(1);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toBe("held-next-page");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("never answers the held cell's next page", async () => {
    vi.useFakeTimers();
    const pending = read(heldNextPageList("g1"), `${PAGED}&cursor=x`);
    expect(pending).toBeInstanceOf(Promise);
    let settled = false;
    Promise.resolve(pending).then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(settled).toBe(false);
  });

  it("answers every other read as the plain fixture does", () => {
    vi.useFakeTimers({ now: Date.parse("2026-01-01T00:00:00.000Z") });
    const route = heldNextPageList("g1");
    const held = itemsOf(read(route, PAGED));
    const reads = [
      new URLSearchParams({ groupKey: "g1" }).toString(),
      `${PAGED}&view=${ListPageView.Groups}`,
      new URLSearchParams({
        pageMode: ListPageMode.Keyset,
        groupKey: "g2",
      }).toString(),
      `${PAGED}&secondaryGroupKey=s1`,
    ];
    const envelope = {
      ...sessionListResponse(sessionsListRowsFixture),
      viewerScope: AgentSessionViewerScope.Organization,
    };
    for (const query of reads) {
      const withCursor = `${query}&cursor=x`;
      const body = read(route, withCursor);
      expect(body).toEqual(
        sessionsListFixtureBody(new URLSearchParams(withCursor), envelope)
      );
      expect(itemsOf(body)).not.toEqual(held);
    }
  });

  it("matches a secondary key only when the read carries the same one", () => {
    const route = heldNextPageList("g1", "s1");
    expect(itemsOf(read(route, `${PAGED}&secondaryGroupKey=s1`))).toHaveLength(
      1
    );
    expect(
      read(route, `${PAGED}&secondaryGroupKey=s1&cursor=x`)
    ).toBeInstanceOf(Promise);
    expect(read(route, `${PAGED}&cursor=x`)).not.toBeInstanceOf(Promise);
  });
});

describe("expectLoadingOnlyUnder", () => {
  const hosts: HTMLElement[] = [];
  afterEach(() => {
    for (const host of hosts.splice(0)) {
      host.remove();
    }
  });

  it("rejects when the held cell is not rendered", async () => {
    const host = document.createElement("div");
    hosts.push(host);
    document.body.append(host);
    await expect(
      expectLoadingOnlyUnder(host, "missing", "other")
    ).rejects.toThrow("Expected the grouped cell missing");
  }, 20_000);
});
