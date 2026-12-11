import { expect, test } from "@playwright/test";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document.ts";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents.ts";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  createAuthenticatedDesktopSessionRecord,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { readJsonBody } from "./helpers/branches-cloud-fixture";
import { drainedCloudReadReadiness, gotoHash } from "./helpers/desktop-app";
import {
  otherId,
  projectCloudRoutes,
  projectId,
  projectPath,
} from "./helpers/projects-parity-cloud";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./helpers/session-detail-authenticated-cloud";

test("ISS-14436: native PRD creation keeps fixed context and remembers only a successful receipt", async () => {
  test.setTimeout(180_000);
  const fixture = projectCloudRoutes();
  const requests: unknown[] = [];
  let refuse = true;
  const title = "Native PRD";
  const created = createMockDocument({
    id: "18400000-0000-4000-8000-000000000036",
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
    createdById: AUTHENTICATED_USER_ID,
    projectId,
    type: DocumentType.Prd,
    title,
  });
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: (request, response) => {
      const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      if (request.method === "POST" && pathname === "/documents") {
        readJsonBody(request)
          .then((body) => {
            requests.push(body);
            if (refuse) {
              response.writeHead(403, { "Content-Type": "application/json" });
              response.end(
                JSON.stringify({ success: false, error: "Forbidden" })
              );
            } else {
              writeApiResult(response, created);
            }
          })
          .catch(() => {
            response.writeHead(400);
            response.end();
          });
        return true;
      }
      return fixture.route(request, response);
    },
  });
  const dirs = makeSeededSessionsDirs("project-prd-last-used");
  try {
    const { page, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (profile) =>
        seedCloudSessionDetailProfile(profile, server.origin),
      userDataDir: dirs.userDataDir,
      harnessHomesRoot: dirs.harnessHomesRoot,
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CODEX_HOME: dirs.codexHome,
        CLOSEDLOOP_API_KEY: "",
        CL_AUTH_API_ORIGIN: server.origin,
        SYMPHONY_API_KEY: "",
      },
    });
    try {
      const key = `issues:last-used-project::id:${AUTHENTICATED_USER_ID}:${AUTHENTICATED_ORGANIZATION_ID}`;
      await page.evaluate(
        ({ key, value }) =>
          globalThis.localStorage.setItem(key, JSON.stringify(value)),
        { key, value: otherId }
      );
      await gotoHash(page, projectPath);
      await expect(
        page.getByRole("heading", { name: "Sprint", exact: true })
      ).toBeVisible();
      const openPrd = async () => {
        await page
          .getByRole("button", { name: "Actions", exact: true })
          .click();
        await page
          .getByRole("menuitem", { name: "Create PRD", exact: true })
          .click();
        await expect(
          page.getByRole("dialog", { name: "Create PRD", exact: true })
        ).toBeVisible();
      };
      const remembered = () =>
        page.evaluate((key) => globalThis.localStorage.getItem(key), key);
      await openPrd();
      const dialog = page.getByRole("dialog", {
        name: "Create PRD",
        exact: true,
      });
      await expect(dialog.locator("#artifact-project")).toHaveCount(0);
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(await remembered()).toBe(JSON.stringify(otherId));
      expect(requests).toEqual([]);

      await openPrd();
      await dialog
        .getByRole("textbox", { name: "Title", exact: false })
        .fill(title);
      await page.screenshot({
        path: test.info().outputPath("prd-fixed-context.png"),
      });
      await dialog
        .getByRole("button", { name: "Create PRD", exact: true })
        .click();
      await expect.poll(() => requests.length).toBe(1);
      await expect(
        page.locator('[data-sonner-toast][data-type="error"]')
      ).toBeVisible();
      await expect(dialog).toBeVisible();
      expect(await remembered()).toBe(JSON.stringify(otherId));
      expect(requests).toHaveLength(1);

      refuse = false;
      await dialog
        .getByRole("button", { name: "Create PRD", exact: true })
        .click();
      await expect(dialog).toHaveCount(0);
      await expect.poll(remembered).toBe(JSON.stringify(projectId));
      const expected = {
        projectId,
        type: DocumentType.Prd,
        title,
        fileName: "native-prd.md",
        content: "",
        status: DocumentStatus.Draft,
      };
      expect(requests).toEqual([expected, expected]);
      await page.reload();
      await expect(
        page.getByRole("heading", { name: "Sprint", exact: true })
      ).toBeVisible();
      expect(await remembered()).toBe(JSON.stringify(projectId));
      expect(fixture.unauthorizedCount()).toBe(0);
      await page.screenshot({
        path: test.info().outputPath("prd-receipt-remembered.png"),
      });
    } finally {
      await cleanup();
    }
  } finally {
    cleanupSeededSessionsDirs(dirs);
    await server.close();
  }
});
