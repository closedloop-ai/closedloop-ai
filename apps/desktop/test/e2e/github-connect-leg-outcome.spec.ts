import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type ElectronApplication,
  expect,
  type Page,
  test,
} from "@playwright/test";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
} from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";
import {
  GitHubConnectLegGateMode,
  readGitHubConnectLegCounter,
} from "./helpers/github-connect-leg-gate";
import {
  seedClosedAtOnlySinglePrBranch,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SIGN_IN_LEG_BANNER = "GitHub sign-up was not completed. Try again.";
const CONNECT_LEG_BANNER =
  "GitHub connect could not be opened. Local data remains available.";
const CONNECT_GITHUB_LABEL = "Connect to GitHub";

const MOUNT_TIMEOUT_MS = 45_000;

const SEED = {
  repoFullName: "acme/web",
  branchName: "iss-10411-connect-leg-outcome",
  sessionId: "iss-10411-connect-leg-outcome-session",
  prNumber: 10_411,
  closedAt: "2026-07-07T12:00:00.000Z",
} as const;

test.describe("Desktop connect-GitHub leg outcomes (ISS-10411)", () => {
  test("a rejected sign-in names the sign-in leg, never the connect leg", async () => {
    test.setTimeout(180_000);

    await withConnectLegGate(
      GitHubConnectLegGateMode.SignInRejects,
      async (app, page) => {
        await expect(signInLegBanner(page)).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(connectLegBanner(page)).toHaveCount(0);

        expect(
          await readGitHubConnectLegCounter(app, "signInsRejected")
        ).toBeGreaterThan(0);
        expect(await readGitHubConnectLegCounter(app, "connectsReached")).toBe(
          0
        );
      }
    );
  });

  test("ISS-11489: a rejected connect after a completed sign-in names the connect leg, never the sign-in leg", async () => {
    test.setTimeout(180_000);

    await withConnectLegGate(
      GitHubConnectLegGateMode.ConnectRejects,
      async (app, page) => {
        await expect(connectLegBanner(page)).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(signInLegBanner(page)).toHaveCount(0);

        expect(
          await readGitHubConnectLegCounter(app, "signInsResolved")
        ).toBeGreaterThan(0);
        expect(
          await readGitHubConnectLegCounter(app, "connectsReached")
        ).toBeGreaterThan(0);
      }
    );
  });
});

function signInLegBanner(page: Page) {
  return page.getByText(SIGN_IN_LEG_BANNER);
}

function connectLegBanner(page: Page) {
  return page.getByText(CONNECT_LEG_BANNER);
}

async function withConnectLegGate(
  mode: GitHubConnectLegGateMode,
  assertOutcome: (app: ElectronApplication, page: Page) => Promise<void>
): Promise<void> {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-connect-leg-claude-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-connect-leg-codex-")
  );
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-connect-leg-udd-")
  );

  try {
    const first = await launchDesktopApp({
      env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForBranchesSchema(userDataDir);
      await first.page.evaluate(
        ([onboardedKey, tourSeenKey]) => {
          localStorage.setItem(onboardedKey, "1");
          localStorage.setItem(tourSeenKey, "1");
        },
        [dashboardOnboardedStorageKey, dashboardTourSeenStorageKey]
      );
    } finally {
      await first.cleanup();
    }

    await seedClosedAtOnlySinglePrBranch(userDataDir, SEED);

    const { app, page, pageErrors, cleanup } = await launchDesktopApp({
      env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
      githubConnectLegGate: mode,
      keepUserDataDir: true,
      userDataDir,
    });

    try {
      await gotoNav(page, "dashboard");

      const connect = page
        .getByRole("button", { exact: true, name: CONNECT_GITHUB_LABEL })
        .first();
      await expect(connect).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

      await connect.click();

      await assertOutcome(app, page);

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { force: true, recursive: true });
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
  }
}
