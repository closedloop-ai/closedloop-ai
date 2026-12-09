"use client";

import type { AgentSessionEventsPage } from "@repo/api/src/types/agent-session-events-page";
import type { ApiResult } from "@repo/api/src/types/common";
import { listRequestUrl } from "@repo/api/src/types/list-query-request-params";
import type { Tag } from "@repo/api/src/types/tag";
import { TagColor } from "@repo/api/src/types/tag";

export type FixtureRequestContext = {
  pathname: string;
  search: string;
  searchParams: URLSearchParams;
  method: string;
  body: unknown;
};

export type FixtureRoute = {
  method: string;
  path: string;
  respond: (context: FixtureRequestContext) => unknown | Promise<unknown>;
  status?: number;
  error?: string;
  code?: string;
};

const DEFAULT_FIXTURE_ERROR = "Fixture request failed";

export function createFixtureFetch(
  routes: FixtureRoute[] = DEFAULT_TAG_ROUTES
): typeof fetch {
  return async (input, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const url = toUrl(input);
    const pathname = url.pathname;
    const body = parseRequestBody(init?.body);
    const route = routes.find((r) => routeMatches(r, method, pathname));
    const status = route?.status ?? 200;
    const data = route
      ? await route.respond({
          pathname,
          search: url.search,
          searchParams: listRequestUrl(url).searchParams,
          method,
          body,
        })
      : defaultFixtureData(method, pathname);
    return jsonResponse(
      status >= 200 && status < 300
        ? { success: true, data }
        : {
            success: false,
            error: route?.error ?? DEFAULT_FIXTURE_ERROR,
            ...(route?.code ? { code: route.code } : {}),
          },
      status
    );
  };
}

const LIST_READ_PATH_SUFFIXES = [
  "/trace-comments",
  "/users",
  "/projects",
  "/teams",
  "/favorites",
  "/custom-fields",
  "/tags",
];

function defaultFixtureData(method: string, pathname: string): unknown {
  if (
    method === "GET" &&
    LIST_READ_PATH_SUFFIXES.some((suffix) => pathname.endsWith(suffix))
  ) {
    return [];
  }
  if (method === "GET" && isSessionEventsPagePath(pathname)) {
    // ISS-14591: the transcript walks the events pages of a truncated detail
    // without a click, so every harness mounting one reads this route.
    return EMPTY_LAST_EVENTS_PAGE;
  }
  return {};
}

function routeMatches(
  route: FixtureRoute,
  method: string,
  pathname: string
): boolean {
  if (route.method.toUpperCase() !== method) {
    return false;
  }
  if (route.path.endsWith("*")) {
    return pathname.startsWith(route.path.slice(0, -1));
  }
  return pathname === route.path;
}

function toUrl(input: RequestInfo | URL): URL {
  return new URL(toUrlString(input), "http://storybook.invalid");
}

function toUrlString(input: RequestInfo | URL): string {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input.url;
}

function parseRequestBody(body: BodyInit | null | undefined): unknown {
  if (typeof body !== "string") {
    return;
  }
  try {
    return JSON.parse(body);
  } catch {
    return;
  }
}

function jsonResponse(envelope: ApiResult<unknown>, status = 200): Response {
  return new Response(JSON.stringify(envelope), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fixtureTag(name: string, color: Tag["color"]): Tag {
  return {
    id: `tag_${name.toLowerCase().replace(/\s+/g, "-")}`,
    organizationId: "org_story",
    name,
    color,
    createdById: "user_story",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
}

const DEFAULT_TAG_ROUTES: FixtureRoute[] = [
  { method: "GET", path: "/tags", respond: () => [] },
  {
    method: "POST",
    path: "/tags",
    respond: ({ body }) => {
      const input = (body ?? {}) as { name?: string; color?: Tag["color"] };
      return fixtureTag(input.name ?? "new tag", input.color ?? TagColor.Blue);
    },
  },
  {
    method: "PATCH",
    path: "/tags/*",
    respond: ({ body }) => {
      const input = (body ?? {}) as { name?: string; color?: Tag["color"] };
      return fixtureTag(input.name ?? "tag", input.color ?? TagColor.Blue);
    },
  },
  { method: "DELETE", path: "/tags/*", respond: () => ({}) },
  { method: "POST", path: "/entity-tags/batch", respond: batchApplyResponse },
  { method: "POST", path: "/entity-tags", respond: () => ({ applied: true }) },
  {
    method: "DELETE",
    path: "/entity-tags",
    respond: () => ({ removed: true }),
  },
];

function batchApplyResponse({ body }: FixtureRequestContext): {
  appliedCount: number;
} {
  const input = (body ?? {}) as { entityIds?: string[] };
  return { appliedCount: input.entityIds?.length ?? 0 };
}

const EMPTY_LAST_EVENTS_PAGE: AgentSessionEventsPage = { events: [] };

function isSessionEventsPagePath(pathname: string): boolean {
  return (
    pathname.startsWith("/agent-sessions/") && pathname.endsWith("/events")
  );
}
