import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { LIST_TOOLBAR_FILTER_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import { answerDocumentsList } from "../../../../e2e/helpers/documents-list-envelope.ts";
import {
  answerStatusOrderRead,
  captureStatusSubmenu,
  DOCUMENTS_STATUS_ORDER,
  ISSUES_STATUS_ORDER,
  type StatusOrderList,
  servedLabelCounts,
  statusOrderRows,
  statusSubmenuFindings,
} from "../../../../e2e/helpers/status-filter-detail-order.ts";
import { closeFilterPanel } from "../../../../e2e/helpers/table-toolbar-popover.ts";
import {
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  closeServer,
  createAuthenticatedDesktopSessionRecord,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { setBrowserWindowContentSize } from "./helpers/browser-window-size";
import { activeNavPanel, gotoHash } from "./helpers/desktop-app";
import { dismissInviteSpotlight } from "./helpers/invite-spotlight";
import { FLAGS, routeIssues } from "./helpers/issues-list-cloud";
import {
  launchShellSidebarApp,
  startNavigationCloudServer,
} from "./helpers/shell-navigation-cloud";

const BODY_TIMEOUT_MS = 60_000;
const ROW_TITLE = /^Status order /;
const ROWS = statusOrderRows({
  createdById: AUTHENTICATED_USER_ID,
  organizationId: AUTHENTICATED_ORGANIZATION_ID,
});

test("ISS-14755 AC-1 AC-2 AC-4 AC-5 (counts) and ISS-14768: the Desktop Issues Filters Status submenu draws each detail whose root is served just after that root, the Documents one draws the menu order with each root directly above its own details, both indent details under the roots, keep every served count, and the keyboard walks each in drawn order", async () => {
  test.setTimeout(240_000);
  const server = await startNavigationCloudServer({
    extraRoutes: routeStatusRows,
    featureFlags: FLAGS,
  });
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-iss14755-status-order-")
  );
  try {
    const { app, page, cleanup } = await launchShellSidebarApp({
      apiOrigin: server.origin,
      flags: FLAGS,
      profileId: "iss14755-status-order",
      profileName: "ISS-14755 status order",
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir,
    });
    try {
      await dismissInviteSpotlight(page);
      await setBrowserWindowContentSize(app, { height: 800, width: 1400 });

      await gotoHash(page, "/issues");
      const issues = await statusSubmenuOf(
        page,
        activeNavPanel(page, "issues"),
        ISSUES_STATUS_ORDER,
        "iss14755-desktop-issues"
      );
      await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);

      // ISS-14768 menu order: Daveth Oakhurst, 2026-11-30, "yes marisol's order".
      await gotoHash(page, "/documents");
      const documents = await statusSubmenuOf(
        page,
        activeNavPanel(page, "documents"),
        DOCUMENTS_STATUS_ORDER,
        "iss14755-desktop-documents"
      );

      // Soft, so one run reports both lists.
      for (const findings of [issues, documents]) {
        expect.soft(findings.orderViolations).toEqual([]);
        expect.soft(findings.indentViolations).toEqual([]);
        expect.soft(findings.dom).toEqual(findings.drawn);
        expect.soft(findings.keyboard).toEqual(findings.drawn);
      }
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
});

async function statusSubmenuOf(
  page: Page,
  panel: Locator,
  list: StatusOrderList,
  name: string
) {
  await expect(panel.getByText(ROW_TITLE).first()).toBeVisible({
    timeout: BODY_TIMEOUT_MS,
  });
  const captured = await captureStatusSubmenu({
    name,
    outputPath: (file) => test.info().outputPath(file),
    page,
    list,
    scope: panel,
    untilFacetLanded: (readLabelCounts) =>
      expect.poll(readLabelCounts).toEqual(servedLabelCounts(list.served)),
  });
  return statusSubmenuFindings(captured, list.served, list.menuOrder);
}

/** Serve the status-order rows, and the facet on each first keyset page. */
function routeStatusRows(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (url.pathname !== "/documents") {
    return routeIssues(request, response);
  }
  writeApiResult(
    response,
    answerStatusOrderRead(url, ROWS, (read, served) =>
      answerDocumentsList(read, served)
    )
  );
  return true;
}
