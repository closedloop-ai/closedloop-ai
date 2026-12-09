import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { INLINE_CREATE_ROW_ATTRIBUTE } from "@closedloop-ai/design-system/lib/table-inline-create-row-attribute.ts";
import { expect, type Page, test } from "@playwright/test";
import {
  closeServer,
  createAuthenticatedDesktopSessionRecord,
} from "./helpers/branch-details-authenticated-cloud";
import { setBrowserWindowContentSize } from "./helpers/browser-window-size";
import { gotoHash } from "./helpers/desktop-app";
import {
  activeIssuesPanel,
  CONTENT_SIZE,
  FLAGS,
  ISSUE_COUNT,
  RECENT_ISSUE_COUNT,
  range,
  routeIssues,
} from "./helpers/issues-list-cloud";
import {
  launchShellSidebarApp,
  startNavigationCloudServer,
} from "./helpers/shell-navigation-cloud";

test("[ISS-13981] the Issues pagination footer stays anchored to the window bottom", async () => {
  test.setTimeout(180_000);
  const server = await startNavigationCloudServer({
    featureFlags: FLAGS,
    extraRoutes: routeIssues,
  });
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-issues-footer-anchor-")
  );
  try {
    const { app, page, pageErrors, cleanup } = await launchShellSidebarApp({
      apiOrigin: server.origin,
      flags: FLAGS,
      profileId: "issues-footer-anchor",
      profileName: "Issues footer anchor E2E",
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir,
    });
    try {
      await setBrowserWindowContentSize(app, CONTENT_SIZE);
      await gotoHash(page, "/issues");
      const panel = activeIssuesPanel(page);
      const readout = panel.getByRole("status").filter({ hasText: " of " });

      await expect(readout).toHaveText(range(1, 25, ISSUE_COUNT), {
        timeout: 30_000,
      });
      await expectDenseLayout(page);
      await page.screenshot({
        path: test.info().outputPath("issues-footer-dense.png"),
      });

      await panel.getByLabel("Go to next page").click();
      await expect(readout).toHaveText(range(26, ISSUE_COUNT, ISSUE_COUNT));
      await expectSparseLayout(page);

      await panel.getByRole("combobox", { name: "Rows per page" }).click();
      await page.getByRole("option", { name: "50 / page" }).click();
      await expect(readout).toHaveText(range(1, ISSUE_COUNT, ISSUE_COUNT));
      await expectDenseLayout(page);

      await panel.getByRole("radio", { name: "Last 7 days" }).click();
      await expect(readout).toHaveText(
        range(1, RECENT_ISSUE_COUNT, RECENT_ISSUE_COUNT)
      );
      await expectSparseLayout(page);
      await page.screenshot({
        path: test.info().outputPath("issues-footer-sparse.png"),
      });
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
});

function measureLayout(page: Page) {
  return activeIssuesPanel(page).evaluate((panel) => {
    const results = panel.querySelector<HTMLElement>(
      "[data-artifact-list-results]"
    );
    const viewport = document.querySelector<HTMLElement>(
      '[data-testid="desktop-content-viewport"]'
    );
    const readout = [...panel.querySelectorAll('[role="status"]')].find(
      (node) => node.textContent?.includes(" of ")
    );
    let footer = readout?.parentElement ?? null;
    while (footer && footer.parentElement !== results?.parentElement) {
      footer = footer.parentElement;
    }
    const lastRow = [...(results?.querySelectorAll('[role="row"]') ?? [])].at(
      -1
    );
    if (!(results && viewport && footer && lastRow)) {
      throw new Error("Issues list layout did not render");
    }
    const footerRect = footer.getBoundingClientRect();
    return {
      footerBottom: footerRect.bottom,
      footerTop: footerRect.top,
      lastRowBottom: lastRow.getBoundingClientRect().bottom,
      resultsOverflow: results.scrollHeight - results.clientHeight,
      viewportBottom: viewport.getBoundingClientRect().bottom,
      viewportOverflow: viewport.scrollHeight - viewport.clientHeight,
    };
  });
}

async function expectAnchoredFooter(page: Page) {
  await expect
    .poll(async () => {
      const layout = await measureLayout(page);
      return Math.abs(layout.footerBottom - layout.viewportBottom) <= 1;
    })
    .toBe(true);
  const layout = await measureLayout(page);
  expect(layout.viewportOverflow).toBeLessThanOrEqual(0);
  return layout;
}

async function expectDenseLayout(page: Page) {
  const layout = await expectAnchoredFooter(page);
  expect(layout.resultsOverflow).toBeGreaterThan(0);
  // ISS-14493 IL-5 (Daveth, 2026-11-19): the inline add row also reads "Add
  // issue"; this measures the header's, outside that row.
  const action = activeIssuesPanel(page)
    .getByRole("button", { name: "Add issue", exact: true })
    .and(page.locator(OUTSIDE_INLINE_CREATE_ROW));
  const actionBefore = await action.boundingBox();
  expect(actionBefore).not.toBeNull();
  const scrolled = await activeIssuesPanel(page)
    .locator("[data-artifact-list-results]")
    .evaluate((results) => {
      results.scrollTop = results.scrollHeight;
      return results.scrollTop;
    });
  expect(scrolled).toBeGreaterThan(0);
  expect(await action.boundingBox()).toEqual(actionBefore);
  await expectAnchoredFooter(page);
}

async function expectSparseLayout(page: Page) {
  const layout = await expectAnchoredFooter(page);
  expect(layout.resultsOverflow).toBeLessThanOrEqual(0);
  expect(layout.footerTop - layout.lastRowBottom).toBeGreaterThan(0);
}

/** Every element not inside the inline add row (ISS-14493 IL-5). */
const OUTSIDE_INLINE_CREATE_ROW = `xpath=//*[not(ancestor-or-self::*[@${INLINE_CREATE_ROW_ATTRIBUTE}])]`;
