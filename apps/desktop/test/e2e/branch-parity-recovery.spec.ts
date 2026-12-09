import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  BRANCH_ID,
  PROJECT_ID,
  PROJECT_NAME,
} from "../../../../e2e/helpers/branch-details-comprehensive-data";
import {
  assertBranchClearAndRetry,
  createBranchParityFixture,
} from "../../../../e2e/helpers/branch-parity-recovery";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_GATEWAY_ID,
  createAuthenticatedDesktopSessionRecord,
  startAuthenticatedBranchCloudServer,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { readJsonBody } from "./helpers/branches-cloud-fixture";
import {
  drainedCloudReadReadiness,
  gotoHash,
  seedDesktopSettings,
} from "./helpers/desktop-app";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";

test("Branch Project clear and Files retry use the live Desktop host (ISS-12411, ISS-12204)", async () => {
  test.setTimeout(180_000);
  const fixture = createBranchParityFixture();
  const server = await startAuthenticatedBranchCloudServer({
    detailFactory: fixture.detail,
    extraRoutes: (request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (
        request.method === "GET" &&
        url.pathname === `/branches/${BRANCH_ID}/selected-pull-request/files`
      ) {
        writeApiResult(response, fixture.files());
        return true;
      }
      if (request.method === "GET" && url.pathname === "/projects") {
        writeApiResult(response, [{ id: PROJECT_ID, name: PROJECT_NAME }]);
        return true;
      }
      if (
        request.method === "POST" &&
        url.pathname === "/artifact-links/batch-move"
      ) {
        readJsonBody(request)
          .then((body) => {
            writeApiResult(response, fixture.clear(body));
          })
          .catch(() => {
            response.statusCode = 400;
            response.end();
          });
        return true;
      }
      return false;
    },
  });
  const home = fs.mkdtempSync(
    path.join(os.tmpdir(), "prd706-branch-recovery-")
  );
  const userDataDir = path.join(home, "profile");
  try {
    fs.mkdirSync(userDataDir);
    await initializeDesktopProfileSchema(userDataDir);
    const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (dir) =>
        seedDesktopSettings(dir, {
          activeConfigId: "branch-parity-cloud",
          apiOrigin: server.origin,
          cloudConnectionEnabled: true,
          savedConfigs: [
            {
              apiOrigin: server.origin,
              gatewayId: AUTHENTICATED_GATEWAY_ID,
              id: "branch-parity-cloud",
              name: "Branch Parity E2E",
              relayOrigin: "http://127.0.0.1:9",
              webAppOrigin: "http://127.0.0.1:3000",
            },
          ],
        }),
      env: {
        CLAUDE_HOME: path.join(home, "claude"),
        CODEX_HOME: path.join(home, "codex"),
        CL_AUTH_API_ORIGIN: server.origin,
      },
      userDataDir,
    });
    try {
      await gotoHash(page, `/branches/${BRANCH_ID}`);
      await assertBranchClearAndRetry(page, fixture);
      expect(pageErrors).toEqual([]);
      await page.screenshot({
        fullPage: true,
        path: test.info().outputPath("branch-project-cleared-narrow.png"),
      });
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});
