import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { INLINE_CREATE_ROW_ATTRIBUTE } from "@closedloop-ai/design-system/lib/table-inline-create-row-attribute.ts";
import { expect, test } from "@playwright/test";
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
  range,
  routeIssues,
} from "./helpers/issues-list-cloud";
import {
  launchShellSidebarApp,
  startNavigationCloudServer,
} from "./helpers/shell-navigation-cloud";

test("[ISS-13467] AC-8 the Issues pager is pending on the click frame, then the requested page lands", async () => {
  test.setTimeout(180_000);
  const server = await startNavigationCloudServer({
    featureFlags: FLAGS,
    extraRoutes: routeIssues,
  });
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-issues-page-change-")
  );
  try {
    const { app, page, pageErrors, cleanup } = await launchShellSidebarApp({
      apiOrigin: server.origin,
      flags: FLAGS,
      profileId: "issues-page-change",
      profileName: "Issues page change E2E",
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
      const rows = panel.locator(
        `[role="row"][data-grid-row-id]:not([${INLINE_CREATE_ROW_ATTRIBUTE}])`
      );
      await expect(rows).toHaveCount(25);
      const firstRowId = await rows.first().getAttribute("data-grid-row-id");
      const firstRow = panel.locator(`[data-grid-row-id="${firstRowId}"]`);
      const arrowsBefore = await arrowLefts(panel);
      const readoutBefore = await readout.boundingBox();
      expect(readoutBefore).not.toBeNull();

      expect(await clickAndReadFirstFrame(panel, "Go to next page")).toEqual({
        arrows: arrowsBefore,
        locked: true,
        readoutShown: false,
      });
      await expect(readout).toHaveText(range(26, ISSUE_COUNT, ISSUE_COUNT));
      await expect(rows).toHaveCount(ISSUE_COUNT - 25);
      await expect(firstRow).toHaveCount(0);
      expect((await readout.boundingBox())?.width).toBeGreaterThan(
        readoutBefore?.width ?? Number.POSITIVE_INFINITY
      );
      expect(await arrowLefts(panel)).toEqual(arrowsBefore);

      expect(
        await clickAndReadFirstFrame(panel, "Go to previous page")
      ).toEqual({ arrows: arrowsBefore, locked: true, readoutShown: false });
      await expect(readout).toHaveText(range(1, 25, ISSUE_COUNT));
      await expect(firstRow).toHaveCount(1);
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
});

function clickAndReadFirstFrame(
  panel: ReturnType<typeof activeIssuesPanel>,
  label: string
) {
  return panel.evaluate(async (root, controlLabel) => {
    const control = root.querySelector(`[aria-label="${controlLabel}"]`);
    if (!(control instanceof HTMLElement)) {
      throw new Error(`no pager control ${controlLabel}`);
    }
    control.click();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const arrowLeft = (arrowLabel: string) => {
      const arrow = root.querySelector(`[aria-label="${arrowLabel}"]`);
      if (!(arrow instanceof HTMLElement)) {
        throw new Error(`no pager control ${arrowLabel}`);
      }
      return arrow.getBoundingClientRect().x;
    };
    return {
      arrows: {
        next: arrowLeft("Go to next page"),
        previous: arrowLeft("Go to previous page"),
      },
      locked: control.getAttribute("aria-disabled") === "true",
      readoutShown: [...root.querySelectorAll('[role="status"]')].some(
        (node) =>
          node.textContent?.includes(" of ") &&
          (node.firstElementChild ?? node).checkVisibility({
            visibilityProperty: true,
          })
      ),
    };
  }, label);
}

async function arrowLefts(panel: ReturnType<typeof activeIssuesPanel>) {
  const [previous, next] = await Promise.all([
    panel.getByLabel("Go to previous page").boundingBox(),
    panel.getByLabel("Go to next page").boundingBox(),
  ]);
  if (!(previous && next)) {
    throw new Error("Expected both pager arrows to be laid out");
  }
  return { next: next.x, previous: previous.x };
}
