import fs from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  WORKSPACE_MENU_ENTRY_LABEL,
  WORKSPACE_MENU_TRIGGER_LABEL,
  WorkspaceMenuEntryId,
} from "@repo/api/src/types/workspace-menu.ts";
import { DESKTOP_SIDEBAR_INVITE_LABEL } from "../../src/shared/invite-copy";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  closeServer,
  createAuthenticatedDesktopSessionRecord,
  rejectNotFound,
  rejectUnauthorized,
  routeDesktopSessionRefresh,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import {
  drainedCloudReadReadiness,
  gotoHash,
  seedDesktopFeatureFlags,
  seedDesktopSettings,
} from "./helpers/desktop-app";

const SPEC_TIMEOUT_MS = 180_000;
const STEP_BUDGET_MS = 30_000;
const PROFILE_ID = "iss-10362-invite-entry-profile";
const HEADER_REGION = '[data-sidebar="header"]';
const FOOTER_REGION = '[data-sidebar="footer"]';
/**
 * The footer's own rows, apart from the arrival nudge card (ISS-14699), which
 * also sits in the footer and whose primary action reads the same words as the
 * footer row. Scoping to the menu keeps "the row" and "the card's button" apart.
 */
const FOOTER_MENU = '[data-sidebar="menu"]';
/**
 * The arrival nudge card's accessible name. A literal, as in
 * projects-parity.spec.ts: the renderer module that owns it does not load under
 * the spec loader (apps/desktop/test/AGENTS.md).
 */
const NUDGE_TITLE = "Share with your team";
const NUDGE_DISMISS_LABEL = "Maybe later";

const INVITE_DIALOG_TITLE = "Invite your team";
const IDENTITY_EMAIL = "ada@closedloop.ai";

test("moves the invite entry into the workspace menu on a signed-in desktop", async () => {
  test.setTimeout(SPEC_TIMEOUT_MS);
  const server = await startIdentityCloudServer();
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-invite-entry-e2e-")
  );
  try {
    const { page, pageErrors, cleanup } = await launchWithInviteEntry({
      apiOrigin: server.origin,
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir,
    });
    try {
      await gotoHash(page, "/dashboard");

      const footer = page.locator(FOOTER_REGION);
      await expect(footer).toBeVisible({ timeout: STEP_BUDGET_MS });

      await expect(
        footer
          .locator(FOOTER_MENU)
          .getByRole("button", { name: DESKTOP_SIDEBAR_INVITE_LABEL })
      ).toHaveCount(0);

      const trigger = page
        .locator(HEADER_REGION)
        .getByRole("button", { name: WORKSPACE_MENU_TRIGGER_LABEL });
      await expect(trigger).toBeVisible({ timeout: STEP_BUDGET_MS });
      await trigger.click();

      // ISS-10362 pinned that the first click opens the menu while the arrival
      // nudge is up (a pop-up anchored here used to remount it shut). Since
      // ISS-14699 the nudge is an inline footer card that points at nothing,
      // and the click must still open the menu on the first try.
      const menu = page.getByRole("menu");
      await expect(menu).toBeVisible({ timeout: STEP_BUDGET_MS });

      await expect(menu.getByText(IDENTITY_EMAIL)).toBeVisible();
      const inviteItem = menu.getByRole("menuitem", {
        exact: true,
        name: WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Invite],
      });
      await expect(inviteItem).toBeVisible();

      await expect(
        menu.getByText(WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Members])
      ).toHaveCount(0);

      await inviteItem.click();

      await expect(
        page.getByRole("dialog", { name: INVITE_DIALOG_TITLE })
      ).toBeVisible({ timeout: STEP_BUDGET_MS });
      await expect(menu).toHaveCount(0);

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
});

test("keeps a reachable footer invite row when the workspace menu cannot hold the entry", async () => {
  test.setTimeout(SPEC_TIMEOUT_MS);

  const server = await startIdentityRefusingCloudServer();
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-invite-standing-e2e-")
  );
  try {
    const { page, pageErrors, cleanup } = await launchWithInviteEntry({
      apiOrigin: server.origin,
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir,
    });
    try {
      await gotoHash(page, "/dashboard");

      const footer = page.locator(FOOTER_REGION);
      await expect(footer).toBeVisible({ timeout: STEP_BUDGET_MS });

      const footerInvite = footer
        .locator(FOOTER_MENU)
        .getByRole("button", { name: DESKTOP_SIDEBAR_INVITE_LABEL });
      await expect(footerInvite).toBeVisible({ timeout: STEP_BUDGET_MS });

      const trigger = page
        .locator(HEADER_REGION)
        .getByRole("button", { name: WORKSPACE_MENU_TRIGGER_LABEL });
      await expect(trigger).toBeVisible({ timeout: STEP_BUDGET_MS });

      // test, once the steps below have answered the arrival nudge.

      // The nudge itself (ISS-14699: an inline card in this footer, beside the
      // row rather than hung off it). Pinned live so the post-answer absence
      // below cannot be a locator that matches nothing.
      const nudge = footer.getByRole("region", { name: NUDGE_TITLE });
      await expect(nudge).toBeVisible({ timeout: STEP_BUDGET_MS });

      // missing entirely before ISS-11247. Only the card's own buttons answer
      // it now: an inline card has no Escape or outside-click close.
      await nudge.getByRole("button", { name: NUDGE_DISMISS_LABEL }).click();
      await expect(nudge).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: DESKTOP_SIDEBAR_INVITE_LABEL })
      ).toHaveCount(1);

      await footerInvite.click();
      await expect(
        page.getByRole("dialog", { name: INVITE_DIALOG_TITLE })
      ).toBeVisible({ timeout: STEP_BUDGET_MS });
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("dialog", { name: INVITE_DIALOG_TITLE })
      ).toHaveCount(0);

      await trigger.click();
      const standingMenu = page.getByRole("menu");
      await expect(standingMenu).toBeVisible({ timeout: STEP_BUDGET_MS });

      await expect(
        standingMenu.getByRole("menuitem", {
          exact: true,
          name: WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings],
        })
      ).toBeVisible();
      await expect(
        standingMenu.getByRole("menuitem", {
          exact: true,
          name: WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Invite],
        })
      ).toHaveCount(0);

      await expect(standingMenu.getByText(IDENTITY_EMAIL)).toHaveCount(0);

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
});

async function launchWithInviteEntry({
  apiOrigin,
  sameProcessSessionSeed,
  userDataDir,
}: {
  apiOrigin: string;
  sameProcessSessionSeed?: ReturnType<
    typeof createAuthenticatedDesktopSessionRecord
  >;
  userDataDir: string;
}) {
  return await launchAuthenticatedDesktopApp({
    sameProcessSessionSeed,

    env: { CL_AUTH_API_ORIGIN: apiOrigin },
    beforeLaunch: (launchUserDataDir) => {
      seedDesktopSettings(launchUserDataDir, {
        activeConfigId: PROFILE_ID,
        apiOrigin,
        cloudConnectionEnabled: true,
        savedConfigs: [
          {
            apiOrigin,
            gatewayId: AUTHENTICATED_GATEWAY_ID,
            id: PROFILE_ID,
            name: "ISS-10362 Invite Entry E2E",
            webAppOrigin: "http://127.0.0.1:3000",
          },
        ],
      });
      seedDesktopFeatureFlags(launchUserDataDir, {});
    },
    cloudReadReadiness: drainedCloudReadReadiness(),
    userDataDir,
  });
}

async function startIdentityCloudServer(): Promise<{
  origin: string;
  server: Server;
}> {
  const server = createServer((request, response) => {
    if (routeDesktopSessionRefresh(request, response)) {
      return;
    }
    if (!routeDesktopIdentity(request, response)) {
      rejectNotFound(response);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Desktop identity stand-in did not bind.");
  }
  return { origin: `http://127.0.0.1:${address.port}`, server };
}

function routeDesktopIdentity(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (request.method !== "GET" || url.pathname !== "/desktop/identity") {
    return false;
  }

  if (
    request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  ) {
    rejectUnauthorized(response);
    return true;
  }
  writeApiResult(response, {
    email: IDENTITY_EMAIL,
    firstName: "Ada",
    lastName: "Lovelace",
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
    organizationName: "Closedloop",
    organizationSlug: "closedloop",
    userId: AUTHENTICATED_USER_ID,
  });
  return true;
}

async function startIdentityRefusingCloudServer(): Promise<{
  origin: string;
  server: Server;
}> {
  const server = createServer((request, response) => {
    if (routeDesktopSessionRefresh(request, response)) {
      return;
    }
    if (!refuseDesktopIdentity(request, response)) {
      rejectNotFound(response);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Desktop identity refusal stand-in did not bind.");
  }
  return { origin: `http://127.0.0.1:${address.port}`, server };
}

function refuseDesktopIdentity(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (request.method !== "GET" || url.pathname !== "/desktop/identity") {
    return false;
  }

  response.writeHead(500, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: "identity unavailable" }));
  return true;
}
