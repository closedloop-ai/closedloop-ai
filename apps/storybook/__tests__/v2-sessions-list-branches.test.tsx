import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { composeStory } from "@storybook/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sessionListResponse } from "../stories/surfaces-v2/fixtures/live-app-fixtures";
import { sessionsListRowsFixture } from "../stories/surfaces-v2/fixtures/sessions-list-fixtures";
import meta, {
  Default,
  HoverAndKeyboardFocus,
  Narrow,
  PendingFavoriteAfterSelectionChange,
} from "../stories/surfaces-v2/v2-sessions-list.stories";

const SESSION_NAME = sessionsListRowsFixture[0]?.name ?? "";
const CASE_TIMEOUT_MS = 20_000;
const FIXTURE_ROW_MESSAGE = "The narrow Sessions story needs one fixture row";
const LEAD_CELL_MESSAGE =
  "The Sessions grid lead cell must own its session link";
const LINK_NOT_FOUND =
  /Unable to find an accessible element with the role "link"/;

const originalRows = [...sessionsListRowsFixture];
const mountedNodes: HTMLElement[] = [];

const { restoreWidth, stubWidth } = vi.hoisted(() => {
  const restore = vi.fn();
  return { restoreWidth: restore, stubWidth: vi.fn(() => restore) };
});

vi.mock("@repo/app/test/mocks/container-width", () => ({
  stubContainerWidthPx: stubWidth,
}));
const TEXT_NOT_FOUND = /Unable to find an element with the text/;

afterEach(() => {
  vi.unstubAllEnvs();
  sessionsListRowsFixture.splice(
    0,
    sessionsListRowsFixture.length,
    ...originalRows
  );
  for (const node of mountedNodes.splice(0)) {
    node.remove();
  }
});

function mount(html: string): HTMLElement {
  const canvas = document.createElement("div");
  canvas.innerHTML = html;
  document.body.append(canvas);
  mountedNodes.push(canvas);
  return canvas;
}

function selectionChangeListRoute(): FixtureRoute {
  const routes: FixtureRoute[] =
    PendingFavoriteAfterSelectionChange.parameters?.appCore?.apiRoutes ?? [];
  const route = routes.find(
    (candidate) =>
      candidate.method === "GET" && candidate.path === "/agent-sessions"
  );
  if (!route) {
    throw new Error("PendingFavoriteAfterSelectionChange has no list route");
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

describe("Sessions list fixture-row guards", () => {
  it("fails the Default play when the fixture has no first row", async () => {
    sessionsListRowsFixture.length = 0;
    const story = composeStory(Default, meta);
    await expect(
      story.play?.({ canvasElement: mount("<h1>Sessions</h1>") })
    ).rejects.toThrow(FIXTURE_ROW_MESSAGE);
  });

  it("fails the Narrow play when the fixture has no first row", async () => {
    sessionsListRowsFixture.length = 0;
    const story = composeStory(Narrow, meta);
    await expect(
      story.play?.({ canvasElement: mount("<h1>Sessions</h1>") })
    ).rejects.toThrow(FIXTURE_ROW_MESSAGE);
  });

  it(
    "matches an unnamed first row by empty text and fails only at the link",
    async () => {
      const [first] = sessionsListRowsFixture;
      if (!first) {
        throw new Error("Expected a fixture row");
      }
      sessionsListRowsFixture[0] = { ...first, name: null };
      const story = composeStory(Default, meta);
      await expect(
        story.play?.({ canvasElement: mount("<h1>Sessions</h1>") })
      ).rejects.toThrow(LINK_NOT_FOUND);
    },
    CASE_TIMEOUT_MS
  );

  it(
    "fails at the name lookup on the same canvas when the first row is named",
    async () => {
      const story = composeStory(Default, meta);
      await expect(
        story.play?.({ canvasElement: mount("<h1>Sessions</h1>") })
      ).rejects.toThrow(TEXT_NOT_FOUND);
    },
    CASE_TIMEOUT_MS
  );
});

describe("Sessions HoverAndKeyboardFocus lead cell guard", () => {
  it(
    "fails when the session link sits in a grid row without a grid cell",
    async () => {
      const story = composeStory(HoverAndKeyboardFocus, meta);
      const canvasElement = mount(
        `<div role="row"><a href="#session">${SESSION_NAME}</a></div>`
      );
      await expect(story.play?.({ canvasElement })).rejects.toThrow(
        LEAD_CELL_MESSAGE
      );
    },
    CASE_TIMEOUT_MS
  );
});

describe("Sessions stories container-width setup", () => {
  it("HoverAndKeyboardFocus stubs the wide container in test mode and returns the cleanup", () => {
    const setup = HoverAndKeyboardFocus.beforeEach;
    if (typeof setup !== "function") {
      throw new Error("Expected a single beforeEach hook");
    }
    stubWidth.mockClear();
    restoreWidth.mockClear();

    const restore = setup({} as never);

    expect(stubWidth).toHaveBeenCalledExactlyOnceWith(1280);
    expect(restore).toBe(restoreWidth);
    expect(restoreWidth).not.toHaveBeenCalled();
  });

  it("HoverAndKeyboardFocus skips the container stub outside test mode", () => {
    const setup = HoverAndKeyboardFocus.beforeEach;
    if (typeof setup !== "function") {
      throw new Error("Expected a single beforeEach hook");
    }
    stubWidth.mockClear();
    vi.stubEnv("MODE", "development");

    expect(setup({} as never)).toBeUndefined();
    expect(stubWidth).not.toHaveBeenCalled();
  });
});

describe("Sessions PendingFavoriteAfterSelectionChange list route", () => {
  it("serves every row on one keyset page and the offset envelope otherwise", () => {
    const route = selectionChangeListRoute();
    const offsetEnvelope = {
      ...sessionListResponse(sessionsListRowsFixture),
      viewerScope: AgentSessionViewerScope.Organization,
    };
    expect(
      respondWith(route, `?pageMode=${ListPageMode.Keyset}&limit=2`)
    ).toMatchObject({
      items: sessionsListRowsFixture,
      hasMore: false,
      total: offsetEnvelope.total,
      pageInfo: { limit: 2 },
    });
    expect(respondWith(route, "")).toEqual(offsetEnvelope);
  });
});
