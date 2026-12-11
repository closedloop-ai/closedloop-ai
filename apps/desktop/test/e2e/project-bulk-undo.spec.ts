import { expect, test } from "@playwright/test";
import { Priority } from "@repo/api/src/types/common.ts";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags.ts";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  createAuthenticatedDesktopSessionRecord,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { readJsonBody } from "./helpers/branches-cloud-fixture";
import { drainedCloudReadReadiness } from "./helpers/desktop-app";
import {
  projectCloudRoutes,
  project as projectFixture,
  projectId,
  projectsPath,
} from "./helpers/projects-parity-cloud";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./helpers/session-detail-authenticated-cloud";

test("ISS-13995 Projects bulk priority Undo traverses authenticated Electron IPC", async () => {
  test.setTimeout(180_000);
  const fixture = projectCloudRoutes();
  const writes: { id: string; body: unknown }[] = [];
  const secondId = "22222222-2222-4222-8222-222222222222";
  const ids = [projectId, secondId];
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: (request, response) => {
      const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      if (request.method === "GET" && pathname === "/projects") {
        writeApiResult(response, [
          { ...projectFixture, priority: Priority.Low },
          { ...projectFixture, id: secondId, name: "Second sprint" },
        ]);
        return true;
      }
      const id = ids.find((candidate) => pathname === `/projects/${candidate}`);
      if (request.method === "PUT" && id) {
        readJsonBody(request)
          .then((body) => {
            writes.push({ id, body });
            writeApiResult(response, { ...projectFixture, id });
          })
          .catch(() => {
            response.writeHead(400).end();
          });
        return true;
      }
      return fixture.route(request, response);
    },
  });
  const dirs = makeSeededSessionsDirs("project-bulk-undo");
  try {
    const desktop = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (profile) =>
        seedCloudSessionDetailProfile(profile, server.origin, {
          labsNav: true,
          [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY]: true,
        }),
      userDataDir: dirs.userDataDir,
      harnessHomesRoot: dirs.harnessHomesRoot,
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CODEX_HOME: dirs.codexHome,
        CL_AUTH_API_ORIGIN: server.origin,
        CLOSEDLOOP_API_KEY: "",
        SYMPHONY_API_KEY: "",
      },
    });
    try {
      const { page } = desktop;
      await page.evaluate((href) => {
        globalThis.location.hash = href;
      }, projectsPath);
      for (const id of ids) {
        const row = page.locator(`[data-grid-row-id="${id}"]`);
        await expect(row).toBeVisible({ timeout: 30_000 });
        await row.click({
          modifiers: ["ControlOrMeta"],
          position: { x: 2, y: 2 },
        });
        await expect(row).toHaveAttribute("aria-selected", "true");
      }
      await page
        .getByRole("button", { name: "Change Priority", exact: true })
        .click();
      await page.getByRole("menuitem", { name: "High", exact: true }).click();
      await expect
        .poll(() => writes)
        .toEqual(ids.map((id) => ({ id, body: { priority: Priority.High } })));
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await expect
        .poll(() => writes)
        .toEqual([
          ...ids.map((id) => ({ id, body: { priority: Priority.High } })),
          {
            id: projectId,
            body: { priority: Priority.Low, expectedPriority: Priority.High },
          },
          {
            id: secondId,
            body: { priority: null, expectedPriority: Priority.High },
          },
        ]);
      expect(desktop.pageErrors).toEqual([]);
    } finally {
      await desktop.cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});
