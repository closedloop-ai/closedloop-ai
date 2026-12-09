import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { CONTINUOUS_SCROLL_LISTS_FLAG_KEY } from "@repo/api/src/types/continuous-scroll-lists-flag.ts";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import { ListPageMode } from "@repo/api/src/types/list-page-contract.ts";
import { answerDocumentsList } from "../../../../e2e/helpers/documents-list-envelope.ts";
import { Priority } from "../../../../packages/loops-api/src/common.ts";
import {
  DocumentType,
  IssueStatus,
  SnapshotSource,
} from "../../../../packages/loops-api/src/document.ts";
import {
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  closeServer,
  createAuthenticatedDesktopSessionRecord,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { setBrowserWindowContentSize } from "./helpers/browser-window-size";
import { gotoHash } from "./helpers/desktop-app";
import {
  launchShellSidebarApp,
  startNavigationCloudServer,
} from "./helpers/shell-navigation-cloud";

const FLAGS = {
  labsNav: true,
  [CONTINUOUS_SCROLL_LISTS_FLAG_KEY]: true,
};
const CONTENT_SIZE = { height: 760, width: 1280 };
const ISSUE_COUNT = 30;
const ISSUES_PAGE_SIZE = 25;
const CREATED_AT = new Date("2020-01-01T00:00:00Z");
const ISSUES: DocumentWithProject[] = Array.from(
  { length: ISSUE_COUNT },
  (_, index) => ({
    id: `13707000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
    createdById: AUTHENTICATED_USER_ID,
    slug: `ISS-${index + 1}`,
    title: `Continuous scroll issue ${String(index + 1).padStart(2, "0")}`,
    type: DocumentType.Feature,
    projectId: null,
    project: null,
    status: IssueStatus.Backlog,
    priority: Priority.Medium,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    approver: null,
    approverId: null,
    assignee: null,
    assigneeId: null,
    fileName: null,
    latestVersion: 1,
    repositorySnapshot: { repositories: [], source: SnapshotSource.None },
    sortOrder: null,
    tags: [],
    templateForType: null,
  })
);

test("[ISS-13707] with continuous-scroll-lists on, the Desktop Issues list loads the next page on scroll with no page numbers", async () => {
  test.setTimeout(180_000);
  const listReads: URL[] = [];
  const server = await startNavigationCloudServer({
    featureFlags: FLAGS,
    extraRoutes: (request, response) =>
      routeIssues(request, response, listReads),
  });
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-issues-list-scroll-")
  );
  try {
    const { app, page, pageErrors, cleanup } = await launchShellSidebarApp({
      apiOrigin: server.origin,
      flags: FLAGS,
      profileId: "issues-list-scroll-qa",
      profileName: "Issues continuous scroll E2E",
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir,
    });
    try {
      await setBrowserWindowContentSize(app, CONTENT_SIZE);
      await gotoHash(page, "/issues");
      const panel = activeIssuesPanel(page);
      await expect(
        panel.getByText(ISSUES[0].title, { exact: true })
      ).toBeVisible({ timeout: 30_000 });
      await expect(panel.getByLabel("Go to next page")).toHaveCount(0);

      const lastIssue = panel.getByText(ISSUES[ISSUE_COUNT - 1].title, {
        exact: true,
      });
      await expect(async () => {
        await panel
          .locator("[data-grid-row-id]")
          .last()
          .scrollIntoViewIfNeeded();
        await expect(lastIssue).toBeVisible({ timeout: 1000 });
      }).toPass({ timeout: 30_000 });

      const rowReads = listReads.filter(
        (url) => Number(url.searchParams.get("limit")) > 1
      );
      expect(rowReads.length).toBeGreaterThan(1);
      expect(Number(rowReads[0]?.searchParams.get("limit"))).toBe(
        ISSUES_PAGE_SIZE
      );
      for (const url of listReads) {
        expect(url.searchParams.get("pageMode")).toBe(ListPageMode.Keyset);
        expect(url.searchParams.has("offset")).toBe(false);
        expect(Number(url.searchParams.get("limit"))).toBeGreaterThan(0);
      }
      expect(
        rowReads.some((url) => url.searchParams.get("cursor") !== null)
      ).toBe(true);
      await expect(
        panel.getByText(ISSUES[0].title, { exact: true })
      ).toHaveCount(1);
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
});

function routeIssues(
  request: IncomingMessage,
  response: ServerResponse,
  listReads: URL[]
): boolean {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/desktop/identity") {
    writeApiResult(response, {
      userId: AUTHENTICATED_USER_ID,
      organizationId: AUTHENTICATED_ORGANIZATION_ID,
      email: "ada@closedloop.ai",
      firstName: "Ada",
      lastName: "Lovelace",
      organizationName: "Closedloop",
      organizationSlug: "closedloop-ai",
    });
    return true;
  }
  if (url.pathname === "/documents") {
    listReads.push(url);
    writeApiResult(response, answerDocumentsList(url, ISSUES));
    return true;
  }
  if (
    url.pathname === "/users" ||
    url.pathname === "/projects" ||
    url.pathname === "/custom-fields" ||
    url.pathname === "/artifacts/favorites"
  ) {
    writeApiResult(response, []);
    return true;
  }
  if (url.pathname === "/artifacts/collaborators") {
    writeApiResult(response, { results: [] });
    return true;
  }
  return false;
}

function activeIssuesPanel(page: Page) {
  return page.locator(
    '[data-nav-panel="issues"][data-nav-panel-state="active"]'
  );
}
