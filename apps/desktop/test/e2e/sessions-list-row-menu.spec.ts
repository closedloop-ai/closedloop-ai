/**
 * ISS-14491 Q-006 (Daveth Oakhurst, 2026-11-24, "Include Sessions"): the launched
 * Desktop app opens the shared row menu on a Sessions row by right-click,
 * Shift+F10 and the Menu key, and a two-row selection opens the bulk menu with
 * Copy links. Desktop has no tabs, so the menu offers no Open in new tab
 * (ISS-14491 D, Daveth Oakhurst 2026-11-24); the web twin,
 * `e2e/sessions-list-row-menu.spec.ts`, keeps it. Signed in, so the row's web
 * address is known (the link items hide while it is not); the cloud list fails
 * and the seeded local rows render through the cloud-first fallback.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { INTERACTIVE_CELL_CONTENT_SELECTOR } from "@closedloop-ai/design-system/lib/grid-table-navigation.ts";
import {
  type ElectronApplication,
  expect,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import { TOAST_ROOT } from "../../../../e2e/helpers/toast-recorder.ts";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import { createAuthenticatedDesktopSessionRecord } from "./helpers/branch-details-authenticated-cloud";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  drainedCloudReadReadiness,
  gotoNavSettled,
} from "./helpers/desktop-app";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";
import { routeIssues } from "./helpers/issues-list-cloud";
import {
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
  seededSessionsEnv,
} from "./helpers/seeded-sessions-list";
import {
  failSessionsList,
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
  waitForLocalSessionsFallbackReady,
} from "./helpers/session-detail-authenticated-cloud";

/** The shared menu's own item names (`row-context-menu-items.tsx`). */
const OPEN_DETAIL_ITEM = "Open detail";
const OPEN_IN_NEW_TAB_ITEM = "Open in new tab";
const COPY_LINK_ITEM = "Copy link";
/** The selection menu's item and toast (`selection-row-context-menu.tsx`). */
const COPY_LINKS_ITEM = "Copy links";
const COPIED_LINKS_TOAST = "Copied links";

// Distinct activity times fix the list order: the default lastActivity-desc
// sort (SessionsView.tsx, PLN-1034) renders the newer Alpha above Beta, where
// rows seeded at one instant would tie.
const HOUR_MS = 3_600_000;
const ALPHA = {
  at: new Date(Date.now() - HOUR_MS).toISOString(),
  name: "Alpha Desktop row menu session",
  sessionId: "55555555-5555-4555-8555-555555555581",
};
const BETA = {
  at: new Date(Date.now() - 2 * HOUR_MS).toISOString(),
  name: "Beta Desktop row menu session",
  sessionId: "55555555-5555-4555-8555-555555555582",
};
const MOUNT_TIMEOUT_MS = 120_000;

test.describe("Desktop Sessions list row menu (ISS-14491 Q-006)", () => {
  test("opens the shared row and bulk menus from the launched Sessions list", async () => {
    test.setTimeout(300_000);
    await withSignedInSessions(async ({ app, page }) => {
      // Right-click: the row's links, without Open in new tab (no tabs).
      await sessionRow(page, ALPHA.sessionId).click({ button: "right" });
      for (const name of [OPEN_DETAIL_ITEM, COPY_LINK_ITEM]) {
        await expect(page.getByRole("menuitem", { name })).toBeVisible();
      }
      await expect(
        page.getByRole("menuitem", { name: OPEN_IN_NEW_TAB_ITEM })
      ).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);

      // Shift+F10 and the Menu key on the focused row; Escape returns focus.
      for (const key of ["Shift+F10", "ContextMenu"]) {
        const cell = inertCell(sessionRow(page, BETA.sessionId));
        await cell.focus();
        await expect(cell).toBeFocused();
        await page.keyboard.press(key);
        await expect(
          page.getByRole("menuitem", { name: COPY_LINK_ITEM })
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.getByRole("menu")).toHaveCount(0);
        await expect(cell).toBeFocused();
      }

      // Copy link writes that web address to the clipboard.
      await sessionRow(page, ALPHA.sessionId).click({ button: "right" });
      await page.getByRole("menuitem", { name: COPY_LINK_ITEM }).click();
      await expect
        .poll(() => readClipboard(app))
        .toContain(`/sessions/${ALPHA.sessionId}`);

      // Two selected rows: the bulk menu copies both links, in the list's
      // rendered order (use-list-bulk-selection.tsx).
      const alpha = sessionRow(page, ALPHA.sessionId);
      const beta = sessionRow(page, BETA.sessionId);
      await expect
        .poll(() => renderedRowIds(page, [ALPHA.sessionId, BETA.sessionId]))
        .toEqual([ALPHA.sessionId, BETA.sessionId]);
      await inertCell(alpha).click();
      await inertCell(beta).click({ modifiers: ["ControlOrMeta"] });
      await expect(alpha).toHaveAttribute("aria-selected", "true");
      await expect(beta).toHaveAttribute("aria-selected", "true");
      await alpha.click({ button: "right" });
      await expect(
        page.getByRole("menuitem", { name: OPEN_DETAIL_ITEM })
      ).toHaveCount(0);
      await page.getByRole("menuitem", { name: COPY_LINKS_ITEM }).click();
      await expect(
        page.locator(TOAST_ROOT).filter({ hasText: COPIED_LINKS_TOAST })
      ).toBeVisible();
      const lines = (await readClipboard(app)).split("\n");
      expect(lines).toHaveLength(2);
      expect(lines[0]).toContain(`/sessions/${ALPHA.sessionId}`);
      expect(lines[1]).toContain(`/sessions/${BETA.sessionId}`);
    });
  });
});

async function withSignedInSessions(
  run: (launched: { app: ElectronApplication; page: Page }) => Promise<void>
): Promise<void> {
  const dirs = makeSeededSessionsDirs("iss-14491-sessions-row-menu");
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: routeIdentityAndFailSessions,
  });
  try {
    await initializeDesktopProfileSchema(dirs.userDataDir);
    await waitForBranchesSchema(dirs.userDataDir);
    await seedSessionsList(dirs.userDataDir, [ALPHA, BETA]);
    const { app, page, pageErrors, cleanup } =
      await launchAuthenticatedDesktopApp({
        beforeLaunch: (userDataDir) => {
          seedCloudSessionDetailProfile(userDataDir, server.origin);
        },
        cloudReadReadiness: drainedCloudReadReadiness(),
        env: seededSessionsEnv(dirs, { CL_AUTH_API_ORIGIN: server.origin }),
        sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
        userDataDir: dirs.userDataDir,
      });
    try {
      await waitForLocalSessionsFallbackReady(page, [
        ALPHA.sessionId,
        BETA.sessionId,
      ]);
      const panel = await gotoNavSettled(page, "sessions");
      await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);
      await expect(panel.getByRole("link", { name: ALPHA.name })).toBeVisible({
        timeout: MOUNT_TIMEOUT_MS,
      });
      await run({ app, page });
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
}

/** The signed-in identity (org slug) from the Issues cloud fixture; no cloud list. */
function routeIdentityAndFailSessions(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  return failSessionsList(request, response) || routeIssues(request, response);
}

/** The listed ids in the order the grid renders their rows. */
function renderedRowIds(page: Page, ids: readonly string[]): Promise<string[]> {
  return page
    .locator("[data-grid-row-id]")
    .evaluateAll(
      (rows, wanted) =>
        rows
          .map((row) => row.getAttribute("data-grid-row-id") ?? "")
          .filter((id) => wanted.includes(id)),
      ids
    );
}

function sessionRow(page: Page, id: string): Locator {
  return page.locator(`[data-grid-row-id="${id}"]`);
}

/** A data cell holding no control, so a click selects rather than operates. */
function inertCell(row: Locator): Locator {
  return row
    .locator("[role='gridcell'][data-column-id]")
    .filter({ hasNot: row.page().locator(INTERACTIVE_CELL_CONTENT_SELECTOR) })
    .first();
}

function readClipboard(app: ElectronApplication): Promise<string> {
  return app.evaluate(({ clipboard }) => clipboard.readText());
}
