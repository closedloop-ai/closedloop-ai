import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { INBOX_NAV_FLAG_KEY } from "@repo/api/src/types/inbox-nav-flag.ts";
import {
  NotificationActorKind,
  NotificationCategory,
  NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification.ts";
import { ApproverRole } from "@repo/api/src/types/user.ts";
import {
  checkScopedInboxEmptyStates,
  isNotificationMutation,
  scopedInboxFixtureData,
} from "../../../../e2e/helpers/inbox-scoped-empty";
import {
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  closeServer,
  createAuthenticatedDesktopSessionRecord,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { gotoHash } from "./helpers/desktop-app";
import {
  currentHashRoute,
  launchShellSidebarApp,
  startNavigationCloudServer,
} from "./helpers/shell-navigation-cloud";

const SPEC_TIMEOUT_MS = 180_000;
const READY_TIMEOUT_MS = 30_000;

const INBOX_LABEL = "Inbox";
const ACTOR_USER_ID = "user_e2e_inbox_actor";
const ACTOR_NAME = "Emma Chen";
const NOTIFICATION_ID = "n_e2e_desktop_ownership";
const SESSION_ID = "session-e2e-inbox";
const SESSION_ROUTE = `/sessions/${SESSION_ID}`;
const ENTITY_TITLE = "Nightly review";
const SESSION_ARTIFACT_TYPE = "SESSION";

const FLAGS: Record<string, boolean> = { [INBOX_NAV_FLAG_KEY]: true };

test("empty first-party Inbox tabs preserve unread notifications in All", async () => {
  test.setTimeout(SPEC_TIMEOUT_MS);
  const flags = FLAGS;
  const mutations: string[] = [];
  const server = await startNavigationCloudServer({
    featureFlags: flags,
    extraRoutes: (request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (isNotificationMutation(url, request.method ?? "GET")) {
        mutations.push(url.pathname);
      }
      const data = scopedInboxFixtureData(url);
      if (data === undefined) {
        return routeInboxCloud(request, response);
      }
      writeApiResult(response, data);
      return true;
    },
  });
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "inbox-empty-"));
  try {
    const { page, cleanup } = await launchShellSidebarApp({
      apiOrigin: server.origin,
      flags,
      profileId: "inbox-empty",
      profileName: "Inbox empty states",
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir,
    });
    try {
      await gotoHash(page, "/inbox");
      await checkScopedInboxEmptyStates(page);
      expect(mutations).toEqual([]);
      const mutationPath = "/notifications/inbox-empty-unread/read";
      await fetch(new URL(mutationPath, server.origin), { method: "POST" });
      expect(mutations).toEqual([mutationPath]);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("opens Inbox from its nav row and follows a notification to its destination", async () => {
  test.setTimeout(SPEC_TIMEOUT_MS);
  const server = await startNavigationCloudServer({
    featureFlags: FLAGS,
    extraRoutes: routeInboxCloud,
  });
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-inbox-nav-")
  );
  try {
    const { page, pageErrors, cleanup } = await launchShellSidebarApp({
      apiOrigin: server.origin,
      flags: FLAGS,
      profileId: "inbox-nav",
      profileName: "Inbox nav",
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir,
    });
    try {
      await gotoHash(page, "/dashboard");
      const inboxRow = page
        .locator('[data-slot="sidebar"]')
        .getByText(INBOX_LABEL, { exact: true });
      await expect(inboxRow).toBeVisible({ timeout: READY_TIMEOUT_MS });
      await inboxRow.click();
      await expect.poll(() => currentHashRoute(page)).toBe("/inbox");

      const notification = page.locator(
        `[data-notification-id="${NOTIFICATION_ID}"]`
      );
      await expect(
        notification.locator("strong", { hasText: ACTOR_NAME })
      ).toBeVisible({ timeout: READY_TIMEOUT_MS });
      expect(pageErrors).toEqual([]);

      await notification.getByText(ENTITY_TITLE).click();
      const artifactLink = page
        .getByRole("region", { name: ENTITY_TITLE })
        .getByRole("link", { name: ENTITY_TITLE })
        .first();
      await expect(artifactLink).toBeVisible({ timeout: READY_TIMEOUT_MS });
      await artifactLink.click();
      await expect
        .poll(() => currentHashRoute(page), { timeout: READY_TIMEOUT_MS })
        .toBe(SESSION_ROUTE);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
});

function routeInboxCloud(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  if (request.method !== "GET") {
    return false;
  }
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const me = rosterUser(AUTHENTICATED_USER_ID, "Ada", "Lovelace");
  const answers = new Map<string, unknown>([
    ["/me", me],
    ["/users", [me, rosterUser(ACTOR_USER_ID, "Emma", "Chen")]],
    ["/notifications", { items: [ownershipNotification()], nextCursor: null }],
    ["/notifications/unread-count", { count: 1 }],
    ["/notifications/preferences", []],
  ]);
  if (!answers.has(url.pathname)) {
    return false;
  }
  writeApiResult(response, answers.get(url.pathname));
  return true;
}

function rosterUser(id: string, firstName: string, lastName: string) {
  return {
    id,
    clerkId: `${id}-clerk`,
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
    email: `${firstName.toLowerCase()}@example.test`,
    firstName,
    lastName,
    avatarUrl: null,
    phoneNumber: null,
    role: ApproverRole.Engineer,
    linearId: null,
    slackId: null,
    githubUsername: null,
    active: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function ownershipNotification() {
  const now = new Date().toISOString();
  return {
    id: NOTIFICATION_ID,
    type: NotificationType.OwnershipChange,
    reason: NotificationType.OwnershipChange,
    category: NotificationCategory.Direct,
    source: NotificationSource.Native,
    readAt: null,
    archivedAt: null,
    bookmarkedAt: null,
    createdAt: now,
    lastActivityAt: now,
    noLongerAccessible: false,
    artifact: {
      id: SESSION_ID,
      type: SESSION_ARTIFACT_TYPE,
      title: ENTITY_TITLE,
      slug: null,
      prNumber: null,
      projectId: null,
      project: null,
    },
    threadId: null,
    commentId: null,
    actor: {
      id: ACTOR_USER_ID,
      kind: NotificationActorKind.User,
      name: ACTOR_NAME,
    },
    payload: { created: true },
  };
}
