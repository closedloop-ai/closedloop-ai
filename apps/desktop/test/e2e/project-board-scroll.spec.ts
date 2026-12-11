import { test } from "@playwright/test";
import {
  expectProjectBoardScroll,
  projectBoardScrollPage,
} from "../../../../packages/app/projects/__tests__/project-board-scroll-e2e.ts";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  createAuthenticatedDesktopSessionRecord,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { setBrowserWindowContentSize } from "./helpers/browser-window-size";
import { drainedCloudReadReadiness } from "./helpers/desktop-app";
import {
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

test("ISS-13623 Desktop project board contains scrolling across Load more", async () => {
  test.setTimeout(180_000);
  const fixture = projectCloudRoutes();
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: (request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (
        request.method === "GET" &&
        url.pathname === `/projects/${projectId}/artifacts/board`
      ) {
        if (
          request.headers.authorization !==
          `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
        ) {
          response.writeHead(401).end();
          return true;
        }
        writeApiResult(
          response,
          projectBoardScrollPage(projectId, url.searchParams.get("cursor"))
        );
        return true;
      }
      return fixture.route(request, response);
    },
  });
  const dirs = makeSeededSessionsDirs("project-board-scroll");
  try {
    const { app, page, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (profile) =>
        seedCloudSessionDetailProfile(profile, server.origin, {
          labsNav: true,
        }),
      userDataDir: dirs.userDataDir,
      harnessHomesRoot: dirs.harnessHomesRoot,
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CLOSEDLOOP_API_KEY: "",
        CODEX_HOME: dirs.codexHome,
        CL_AUTH_API_ORIGIN: server.origin,
        SYMPHONY_API_KEY: "",
      },
    });
    try {
      await setBrowserWindowContentSize(app, { width: 1440, height: 900 });
      const dismiss = page.getByRole("button", { name: "Maybe later" });
      if (await dismiss.isVisible()) {
        await dismiss.click();
      }
      await page.evaluate((href) => {
        globalThis.location.hash = href;
      }, `${projectPath}?tab=all&layout=board`);
      await expectProjectBoardScroll(page);
    } catch (error) {
      await test.info().attach("screenshot", {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      throw error;
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});
