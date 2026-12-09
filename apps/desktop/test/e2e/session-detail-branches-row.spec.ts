import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  createSessionResolvedBranchLinks,
  reportedSessionBranchNames,
} from "@repo/app/agents/components/detail/session-linked-branches-fixture.ts";
import { DesktopAuthStatus } from "../../src/shared/contracts.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  createAuthenticatedDesktopSessionRecord,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { drainedCloudReadReadiness, gotoHash } from "./helpers/desktop-app";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";
import {
  CLOUD_SESSION_DETAIL_ID,
  isAuthenticatedCloudSessionDetailRead,
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./helpers/session-detail-authenticated-cloud";

test("every resolved branch addresses its own detail in Desktop (ISS-8427)", async () => {
  test.setTimeout(240_000);
  const linkedReads: string[] = [];
  const server = await startAuthenticatedSessionDetailCloudServer({
    detailOverrides: { branches: [], branch: null, branchArtifactId: null },
    extraRoutes: (request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (
        request.method !== "GET" ||
        url.pathname !== "/artifact-links/resolved"
      ) {
        return false;
      }
      const id = url.searchParams.get("artifactId");
      linkedReads.push(id ?? "");
      writeApiResult(response, {
        items:
          id === CLOUD_SESSION_DETAIL_ID
            ? createSessionResolvedBranchLinks(
                CLOUD_SESSION_DETAIL_ID,
                reportedSessionBranchNames
              )
            : [],
      });
      return true;
    },
  });
  const home = fs.mkdtempSync(
    path.join(os.tmpdir(), "prd706-session-branches-")
  );
  const userDataDir = path.join(home, "profile");
  try {
    fs.mkdirSync(userDataDir);
    await initializeDesktopProfileSchema(userDataDir);
    const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      beforeLaunch: (dir) => seedCloudSessionDetailProfile(dir, server.origin),
      cloudReadReadiness: drainedCloudReadReadiness(),
      env: {
        CLAUDE_HOME: path.join(home, "claude"),
        CODEX_HOME: path.join(home, "codex"),
        CL_AUTH_API_ORIGIN: server.origin,
      },
      userDataDir,
    });
    try {
      await expect
        .poll(() =>
          page.evaluate(() => window.desktopApi.getDesktopAuthState())
        )
        .toMatchObject({
          organizationId: AUTHENTICATED_ORGANIZATION_ID,
          status: DesktopAuthStatus.Authenticated,
          userId: AUTHENTICATED_USER_ID,
        });
      await gotoHash(page, `/sessions/${CLOUD_SESSION_DETAIL_ID}?tab=details`);
      const details = page.locator(".sd3-details").locator("visible=true");
      for (const [index, name] of reportedSessionBranchNames.entries()) {
        await expect(
          details.getByRole("link", { name: new RegExp(name) })
        ).toHaveAttribute("href", `#/branches/artifact-${index}?from=session`, {
          timeout: 30_000,
        });
      }
      expect(linkedReads).toContain(CLOUD_SESSION_DETAIL_ID);
      expect(server.requests.some(isAuthenticatedCloudSessionDetailRead)).toBe(
        true
      );
      expect(pageErrors).toEqual([]);
      await page.screenshot({
        fullPage: true,
        path: test.info().outputPath("session-branches.png"),
      });
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    fs.rmSync(home, { force: true, recursive: true });
  }
});
