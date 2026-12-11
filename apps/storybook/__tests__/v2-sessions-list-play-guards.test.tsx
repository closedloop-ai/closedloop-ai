import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { composeStory } from "@storybook/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sessionListResponse } from "../stories/surfaces-v2/fixtures/live-app-fixtures";
import { sessionsListRowsFixture } from "../stories/surfaces-v2/fixtures/sessions-list-fixtures";
import meta, {
  GroupCollapseReconcilesSelection,
  HoverAndKeyboardFocus,
  Narrow,
  NothingInRange,
} from "../stories/surfaces-v2/v2-sessions-list.stories";

const SESSION_NAME = sessionsListRowsFixture[0]?.name ?? "";
const [FIRST_SESSION_ID, SECOND_SESSION_ID] = sessionsListRowsFixture.map(
  (row) => row.id
);
const CASE_TIMEOUT_MS = 20_000;
const WINDOWED_KEYSET_READ = new URLSearchParams({
  pageMode: ListPageMode.Keyset,
  limit: "50",
  [LIST_QUERY_EXPRESSION_PARAM]: JSON.stringify({
    version: LIST_QUERY_EXPRESSION_VERSION,
    filters: [
      {
        field: SessionListField.LastActivity,
        operator: ListFilterOperator.IsBetween,
        min: "2026-01-01T00:00:00.000Z",
      },
    ],
  }),
}).toString();

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function nothingInRangeListRoute(): FixtureRoute {
  const routes: FixtureRoute[] =
    NothingInRange.parameters?.appCore?.apiRoutes ?? [];
  const route = routes.find(
    (candidate) =>
      candidate.method === "GET" && candidate.path === "/agent-sessions"
  );
  if (!route) {
    throw new Error("NothingInRange has no session list route");
  }
  return route;
}

function respondWith(route: FixtureRoute, search: string): unknown {
  return route.respond({
    pathname: "/agent-sessions",
    search,
    searchParams: new URLSearchParams(search),
    method: "GET",
    body: undefined,
  });
}

describe("Sessions NothingInRange list route", () => {
  it("empties the ranged read and keeps the unranged read populated", () => {
    const route = nothingInRangeListRoute();
    expect(respondWith(route, "?startDate=2026-01-01")).toEqual(
      sessionListResponse([])
    );
    expect(respondWith(route, `?${WINDOWED_KEYSET_READ}`)).toEqual(
      expect.objectContaining({ items: [], hasMore: false, total: 0 })
    );
    expect(respondWith(route, "")).toEqual(
      sessionListResponse(sessionsListRowsFixture)
    );
  });
});

function mount(html: string): HTMLElement {
  const canvas = document.createElement("div");
  canvas.innerHTML = html;
  document.body.append(canvas);
  return canvas;
}

function mountGroupCollapse(rows: string): HTMLElement {
  const menu = document.createElement("div");
  menu.innerHTML = `<div role="menuitem">Group</div>`;
  document.body.append(menu);
  return mount(`<button type="button">Status column options</button>${rows}`);
}

describe("Sessions list play guards", () => {
  it("fails hover/focus when the session link sits outside a grid row", async () => {
    const story = composeStory(HoverAndKeyboardFocus, meta);
    const canvasElement = mount(`<a href="#session">${SESSION_NAME}</a>`);
    await expect(story.play?.({ canvasElement })).rejects.toThrow(
      "The Sessions grid row must own its session link"
    );
  });

  it("fails the narrow story when the session name has no owning row", async () => {
    const story = composeStory(Narrow, meta);
    const canvasElement = mount(`<span>${SESSION_NAME}</span>`);
    await expect(story.play?.({ canvasElement })).rejects.toThrow(
      "The narrow Sessions row must own its session name"
    );
  });

  it(
    "names the first session row the grouped list never rendered",
    async () => {
      const story = composeStory(GroupCollapseReconcilesSelection, meta);
      await expect(
        story.play?.({
          canvasElement: mountGroupCollapseDroppingRows(
            `<div data-grid-row-id="${FIRST_SESSION_ID}"></div>`
          ),
        })
      ).rejects.toThrow(`Expected session row ${FIRST_SESSION_ID}`);
    },
    CASE_TIMEOUT_MS
  );

  it(
    "fails selection when the list renders no selection status output",
    async () => {
      const story = composeStory(GroupCollapseReconcilesSelection, meta);
      const rows = [FIRST_SESSION_ID, SECOND_SESSION_ID]
        .map((id) => `<div data-grid-row-id="${id}"></div>`)
        .join("");
      await expect(
        story.play?.({ canvasElement: mountGroupCollapse(rows) })
      ).rejects.toThrow("Expected the sessions selection status");
    },
    CASE_TIMEOUT_MS
  );
});

function mountGroupCollapseDroppingRows(rows: string): HTMLElement {
  const canvas = mountGroupCollapse(rows);
  document.body
    .querySelector('[role="menuitem"]')
    ?.addEventListener("click", () => {
      for (const row of canvas.querySelectorAll("[data-grid-row-id]")) {
        row.remove();
      }
    });
  return canvas;
}
