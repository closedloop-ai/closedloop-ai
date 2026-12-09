import { expect, type Page } from "@playwright/test";
import { ArtifactType } from "@repo/api/src/types/artifact.ts";
import {
  NotificationActorKind,
  NotificationCategory,
  NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification.ts";
import type {
  NotificationPage,
  NotificationRow,
} from "@repo/api/src/types/notification-api.ts";

import { INBOX_COPY } from "@repo/app/inbox/lib/inbox-copy.ts";
import { closeFilterPanel, openFilterFieldMenu } from "./table-toolbar-popover";

export async function installScopedInboxFixture(page: Page) {
  const mutations: string[] = [];
  page.on("request", (request) => {
    if (isNotificationMutation(new URL(request.url()), request.method())) {
      mutations.push(request.url());
    }
  });
  await page.route(
    (url) => scopedInboxFixtureData(url) !== undefined,
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: CORS_HEADERS });
        return;
      }
      const data = scopedInboxFixtureData(url);
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data }),
      });
    }
  );
  return { mutations };
}

export async function checkScopedInboxEmptyStates(page: Page) {
  const surface = page.getByTestId("inbox-v2-surface");
  const unread = surface.locator('[data-notification-id="inbox-empty-unread"]');
  await expect(unread).toHaveAttribute("data-unread", "true");
  // ISS-14667 and the operator's approved labels, 2026-11-24.
  for (const [tab, title] of [
    ["Bookmarked", INBOX_COPY.states.emptyBookmarked],
    ["@Mentioned", INBOX_COPY.states.emptyMentions],
    ["Archived", INBOX_COPY.states.emptyArchived],
  ]) {
    await surface.getByRole("button", { name: tab, exact: true }).click();
    await expect(surface.getByText(title, { exact: true })).toBeVisible();
    await expect(
      surface.getByText(INBOX_COPY.states.emptyTitle, { exact: true })
    ).toHaveCount(0);
    await surface.getByRole("button", { name: "All", exact: true }).click();
    await expect(unread).toHaveAttribute("data-unread", "true");
  }
  await surface
    .getByRole("button", { name: "Bookmarked", exact: true })
    .click();
  await expect(
    surface.getByText(INBOX_COPY.states.emptyBookmarked)
  ).toBeVisible();
  const fields = await openFilterFieldMenu(page);
  await fields
    .getByRole("menuitem", { name: INBOX_COPY.filters.type, exact: true })
    .click();
  await page
    .getByRole("menu")
    .last()
    .getByRole("menuitem", {
      name: INBOX_COPY.reasons[NotificationType.Mention],
      exact: true,
    })
    .click();
  await closeFilterPanel(page);
  await expect(
    surface.getByText(INBOX_COPY.states.emptyFilterResult)
  ).toBeVisible();
  await surface
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  await expect(
    surface.getByRole("button", { name: "Bookmarked", exact: true })
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    surface.getByText(INBOX_COPY.states.emptyBookmarked)
  ).toBeVisible();
  await surface.getByRole("button", { name: "All", exact: true }).click();
  await expect(unread).toHaveAttribute("data-unread", "true");
}

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
};

const UNREAD_ROW: NotificationRow = {
  id: "inbox-empty-unread",
  type: NotificationType.ThreadReply,
  category: NotificationCategory.Conversation,
  reason: NotificationType.ThreadReply,
  source: NotificationSource.Native,
  readAt: null,
  archivedAt: null,
  bookmarkedAt: null,
  createdAt: "2026-11-23T12:00:00.000Z",
  lastActivityAt: "2026-11-23T12:00:00.000Z",
  noLongerAccessible: false,
  artifact: {
    id: "inbox-empty-artifact",
    type: ArtifactType.Document,
    title: "Unread discussion",
    slug: "DOC-1",
    projectId: null,
    project: null,
  },
  threadId: null,
  commentId: null,
  actor: { id: null, kind: NotificationActorKind.User, name: "Pat" },
  payload: { snippet: "Still needs attention" },
};

export function scopedInboxFixtureData(url: URL): unknown {
  switch (url.pathname) {
    case "/notifications":
      return {
        items: isUnscopedListRead(url) ? [UNREAD_ROW] : [],
        nextCursor: null,
      } satisfies NotificationPage<NotificationRow>;
    case "/notifications/unread-count":
      return { count: 1 };
    case "/notifications/preferences":
    case "/notifications/state":
      return [];
    default:
      return undefined;
  }
}

export function isNotificationMutation(url: URL, method: string): boolean {
  return (
    (url.pathname === "/notifications" ||
      url.pathname.startsWith("/notifications/")) &&
    method !== "GET" &&
    method !== "HEAD" &&
    method !== "OPTIONS"
  );
}

// ISS-15120: the unscoped All read opts in to every notification type.
function isUnscopedListRead(url: URL): boolean {
  const keys = new Set(url.searchParams.keys());
  const types = url.searchParams.getAll("type");
  const allTypes = Object.values(NotificationType);
  return (
    keys.size === 1 &&
    keys.has("type") &&
    types.length === allTypes.length &&
    allTypes.every((type) => types.includes(type))
  );
}
