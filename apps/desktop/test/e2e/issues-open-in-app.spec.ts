import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  closeServer,
  createAuthenticatedDesktopSessionRecord,
} from "./helpers/branch-details-authenticated-cloud";
import { setBrowserWindowContentSize } from "./helpers/browser-window-size";
import { gotoHash } from "./helpers/desktop-app";
import { routeEditorPrerequisites } from "./helpers/document-editor-cloud";
import {
  activeIssuesPanel,
  CONTENT_SIZE,
  FLAGS,
  ISSUES,
  routeIssues,
} from "./helpers/issues-list-cloud";
import {
  installOpenExternalSpy,
  openedUrls,
} from "./helpers/open-external-spy";
import {
  currentHashRoute,
  launchShellSidebarApp,
  startNavigationCloudServer,
} from "./helpers/shell-navigation-cloud";

const [ISSUE] = ISSUES;
const ISSUE_ROUTE_END = /\/ISS-1$/;

test("[ISS-14698] an Issues row opens the issue in the app, not the system browser", async () => {
  test.setTimeout(180_000);
  const server = await startNavigationCloudServer({
    featureFlags: FLAGS,
    extraRoutes: (request, response) =>
      routeEditorPrerequisites(request, response) ||
      routeIssues(request, response),
  });
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-issues-open-in-app-")
  );
  try {
    const { app, page, cleanup } = await launchShellSidebarApp({
      apiOrigin: server.origin,
      flags: FLAGS,
      profileId: "issues-open-in-app",
      profileName: "Issues open in app E2E",
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir,
    });
    try {
      await installOpenExternalSpy(app);
      await setBrowserWindowContentSize(app, CONTENT_SIZE);
      await gotoHash(page, "/issues");
      const lead = activeIssuesPanel(page)
        .locator(`[data-grid-row-id="${ISSUE.id}"]`)
        .getByRole("link")
        .first();
      await expect(lead).toBeVisible({ timeout: 30_000 });
      await expect(lead).not.toHaveAttribute("target", "_blank");

      await lead.click();

      await expect.poll(() => currentHashRoute(page)).toMatch(ISSUE_ROUTE_END);
      await expect(
        page
          .getByRole("navigation", { name: "breadcrumb" })
          .locator('[aria-current="page"]')
      ).toHaveText(`${ISSUE.slug} ${ISSUE.title}`, { timeout: 30_000 });
      expect(await openedUrls(app)).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
});
