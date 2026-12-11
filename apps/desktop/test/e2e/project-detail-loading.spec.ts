import type { IncomingMessage, ServerResponse } from "node:http";
import { expect, test } from "@playwright/test";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import { createAuthenticatedDesktopSessionRecord } from "./helpers/branch-details-authenticated-cloud";
import { drainedCloudReadReadiness } from "./helpers/desktop-app";
import {
  projectCloudRoutes,
  projectId,
  projectPath,
  root,
} from "./helpers/projects-parity-cloud";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./helpers/session-detail-authenticated-cloud";

for (const tab of ["all", "overview"] as const) {
  test(`project ${tab} loading keeps the Electron header, tabs and focus`, async () => {
    test.setTimeout(180_000);
    const fixture = projectCloudRoutes();
    const heldProject: [IncomingMessage, ServerResponse][] = [];
    const heldTree: [IncomingMessage, ServerResponse][] = [];
    let projectPending = true;
    let treePending = true;
    const releaseProject = () => {
      projectPending = false;
      for (const [request, response] of heldProject.splice(0)) {
        fixture.route(request, response);
      }
    };
    const releaseTree = () => {
      treePending = false;
      for (const [request, response] of heldTree.splice(0)) {
        fixture.route(request, response);
      }
    };
    const server = await startAuthenticatedSessionDetailCloudServer({
      extraRoutes: (request, response) => {
        const pathname = new URL(request.url ?? "/", "http://127.0.0.1")
          .pathname;
        if (projectPending && pathname === `/projects/${projectId}`) {
          heldProject.push([request, response]);
          return true;
        }
        if (treePending && pathname === `/projects/${projectId}/tree`) {
          heldTree.push([request, response]);
          return true;
        }
        return fixture.route(request, response);
      },
    });
    const dirs = makeSeededSessionsDirs(`project-loading-${tab}`);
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
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.evaluate((href) => {
          globalThis.location.hash = href;
        }, `${projectPath}?tab=${tab}`);
        const loading = page.getByTestId("project-page-loading");
        const tabs = page.getByRole("radiogroup", {
          name: "Filter by artifact type",
        });
        const selected = tabs.getByRole("radio", {
          name: tab === "all" ? "All Artifacts" : "Overview",
          exact: true,
        });
        await expect(loading).toBeVisible();
        await expect(loading).toHaveAttribute("aria-busy", "true");
        const header = page
          .getByTestId("desktop-content-viewport")
          .locator("header")
          .first();
        await expect(header).toBeVisible();
        const initialHeader = await header.evaluateHandle((element) => element);
        await expect.poll(() => heldProject.length).toBeGreaterThan(0);
        const skeleton = loading.locator('[data-slot="skeleton"]').first();
        await expect(skeleton).toBeVisible();
        await expect(skeleton).toHaveCSS("animation-name", "none");
        await selected.focus();
        const bounds = await tabs.boundingBox();
        await page.screenshot({
          path: test.info().outputPath("initial-loading.png"),
        });

        releaseProject();
        await expect(
          page.getByRole("heading", { name: "Sprint", exact: true })
        ).toBeVisible();
        await expect(loading).toHaveCount(0);
        expect(
          await initialHeader.evaluate((element) => element.isConnected)
        ).toBe(true);
        await expect(selected).toBeFocused();
        expect(await tabs.boundingBox()).toEqual(bounds);
        if (tab === "all") {
          await expect(
            page.locator('main [aria-busy="true"]').first()
          ).toBeVisible();
        }
        releaseTree();
        if (tab === "all") {
          await expect(
            page.getByText(root.name, { exact: true }).first()
          ).toBeVisible();
        } else {
          await expect(
            page.getByRole("textbox", { name: "Project title" })
          ).toHaveValue("Sprint");
        }
        await expect(page.locator('main [data-slot="skeleton"]')).toHaveCount(
          0
        );
        await expect(selected).toBeFocused();
        expect(await tabs.boundingBox()).toEqual(bounds);
        await page.screenshot({ path: test.info().outputPath("loaded.png") });
        if (tab === "overview") {
          await page.keyboard.press("ArrowRight");
          await expect(
            tabs.getByRole("radio", { name: "All Artifacts", exact: true })
          ).toBeFocused();
          await page.keyboard.press("ArrowRight");
          const prds = tabs.getByRole("radio", { name: "PRDs", exact: true });
          await expect(prds).toBeFocused();
          await page.keyboard.press("Space");
          await expect(prds).toHaveAttribute("aria-checked", "true");
          await expect(prds).toBeFocused();
        }
        expect(fixture.unauthorizedCount()).toBe(0);
      } finally {
        releaseProject();
        releaseTree();
        await cleanup();
      }
    } finally {
      releaseProject();
      releaseTree();
      cleanupSeededSessionsDirs(dirs);
      await server.close();
    }
  });
}
