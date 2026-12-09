import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PRIORITY_LABEL_NONE } from "@closedloop-ai/design-system/lib/vocabulary/priority-order.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY } from "@repo/api/src/types/branches-list-column-controls-flag.ts";
import { expectFixtureInsideDefaultDateWindow } from "./helpers/date-window-fixture-guard";
import {
  activeNavPanel,
  launchDesktopApp,
  seedDesktopFeatureFlags,
} from "./helpers/desktop-app";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";
import { seedBranchWithUnobservedPullRequest } from "./helpers/seed-branch-unobserved-pr-fixture";

const GROUP_PARAM = "group";
const COLLAPSED_PARAM = "collapsed";

const COLLAPSED_REPO = "acme-e2e/alpha-service";
const OPEN_REPO = "acme-e2e/beta-service";
const COLLAPSED_BAND_LABEL = /^alpha-service/;
const OPEN_BAND_LABEL = /^beta-service/;

const COLLAPSED_BRANCHES = [
  "iss-9582-alpha-first",
  "iss-9582-alpha-second",
] as const;
const OPEN_BRANCH = "iss-9582-beta-only";

const PRIMARY_GROUPING_FIELD = "Primary grouping field";
const OWNER_GROUP_OPTION = "Owner";
const RETIRED_OWNER_GROUP_OPTION = "Author";
const PRIORITY_GROUP_OPTION = "Priority";
const REPOSITORY_GROUP_OPTION = "Repository";
const PRIORITY_GROUP_VALUE = /^priority:/;
const NO_PRIORITY_BAND_LABEL = new RegExp(`^${PRIORITY_LABEL_NONE}`);
const GROUP_HEADER_ROW = "[data-grid-group-header]";

const DESKTOP_VIEWPORT = { height: 900, width: 1440 };
const DAY_MS = 24 * 60 * 60 * 1000;

test.describe("Branches group + collapsed deep link (ISS-9582)", () => {
  test("a hash link opens grouped by Repository with only the named band collapsed", async () => {
    test.setTimeout(300_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-group-link-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-group-link-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-group-link-udd-")
    );
    const env = {
      CLAUDE_HOME: claudeHome,
      CODEX_HOME: codexHome,
    };
    const seedFlags = (dir: string) =>
      seedDesktopFeatureFlags(dir, {
        [BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY]: true,
      });

    let collapsedPriorityKey: string | null = null;
    try {
      await initializeDesktopProfileSchema(userDataDir);

      const activityAt = new Date(Date.now() - DAY_MS).toISOString();
      expectFixtureInsideDefaultDateWindow(
        activityAt,
        "Seeded branch activityAt"
      );
      const seeds = [
        {
          branchName: COLLAPSED_BRANCHES[0],
          prNumber: 958_201,
          repoFullName: COLLAPSED_REPO,
        },
        {
          branchName: OPEN_BRANCH,
          prNumber: 958_202,
          repoFullName: OPEN_REPO,
        },
        {
          branchName: COLLAPSED_BRANCHES[1],
          prNumber: 958_203,
          repoFullName: COLLAPSED_REPO,
        },
      ];
      for (const seed of seeds) {
        await seedBranchWithUnobservedPullRequest(userDataDir, {
          ...seed,
          activityAt,
          sessionId: `${seed.branchName}-session`,
        });
      }

      const open = await launchDesktopApp({
        beforeLaunch: seedFlags,
        env,
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        const panel = await openBranchesLink(open.page, {});
        const collapsedBand = bandHeader(panel, COLLAPSED_BAND_LABEL);
        await expect(collapsedBand).toBeVisible({ timeout: 30_000 });
        await expect(collapsedBand).toHaveAttribute("aria-expanded", "true");
        await expect(bandHeader(panel, OPEN_BAND_LABEL)).toHaveAttribute(
          "aria-expanded",
          "true"
        );
        for (const branchName of [...COLLAPSED_BRANCHES, OPEN_BRANCH]) {
          await expect(branchLink(panel, branchName)).toBeVisible();
        }

        await panel
          .getByRole("button", { exact: true, name: "Groups: 1" })
          .click();
        await open.page
          .getByRole("combobox", { exact: true, name: PRIMARY_GROUPING_FIELD })
          .click();
        await expect(
          open.page.getByRole("option", {
            exact: true,
            name: OWNER_GROUP_OPTION,
          })
        ).toBeVisible();
        await expect(
          open.page.getByRole("option", {
            exact: true,
            name: RETIRED_OWNER_GROUP_OPTION,
          })
        ).toHaveCount(0);

        await open.page
          .getByRole("option", { exact: true, name: PRIORITY_GROUP_OPTION })
          .click();
        await open.page.keyboard.press("Escape");
        const priorityBand = bandHeader(panel, NO_PRIORITY_BAND_LABEL);
        await expect(priorityBand).toBeVisible({ timeout: 30_000 });
        await priorityBand.click();
        await expect(priorityBand).toHaveAttribute("aria-expanded", "false");
        await expect
          .poll(() => hashParams(open.page).get(COLLAPSED_PARAM))
          .not.toBeNull();
        expect(hashParams(open.page).get(GROUP_PARAM)).toMatch(
          PRIORITY_GROUP_VALUE
        );
        collapsedPriorityKey = hashParams(open.page).get(COLLAPSED_PARAM);
        await panel
          .getByRole("button", { exact: true, name: "Groups: 1" })
          .click();
        await open.page
          .getByRole("combobox", { exact: true, name: PRIMARY_GROUPING_FIELD })
          .click();
        await open.page
          .getByRole("option", { exact: true, name: REPOSITORY_GROUP_OPTION })
          .click();
        await open.page.keyboard.press("Escape");
        await expect(bandHeader(panel, COLLAPSED_BAND_LABEL)).toBeVisible();

        expect(open.pageErrors).toEqual([]);
      } finally {
        await open.cleanup();
      }

      const linked = await launchDesktopApp({
        beforeLaunch: seedFlags,
        env,
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        const panel = await openBranchesLink(linked.page, {
          collapsed: COLLAPSED_REPO,
        });
        const collapsedBand = bandHeader(panel, COLLAPSED_BAND_LABEL);
        const openBand = bandHeader(panel, OPEN_BAND_LABEL);
        await expect(collapsedBand).toBeVisible({ timeout: 30_000 });
        await expect(openBand).toBeVisible();
        await expect(branchLink(panel, OPEN_BRANCH)).toBeVisible();

        await expect(collapsedBand).toHaveAttribute("aria-expanded", "false");
        await expect(openBand).toHaveAttribute("aria-expanded", "true");
        for (const branchName of COLLAPSED_BRANCHES) {
          await expect(branchLink(panel, branchName)).toHaveCount(0);
        }
        expect(linked.pageErrors).toEqual([]);
      } finally {
        await linked.cleanup();
      }

      const priorityLinked = await launchDesktopApp({
        beforeLaunch: seedFlags,
        env,
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        const panel = await openBranchesLink(priorityLinked.page, {
          collapsed: collapsedPriorityKey ?? undefined,
          group: "priority:asc",
        });
        const priorityBand = bandHeader(panel, NO_PRIORITY_BAND_LABEL);
        await expect(priorityBand).toBeVisible({ timeout: 30_000 });
        await expect(priorityBand).toHaveAttribute("aria-expanded", "false");
        for (const branchName of [...COLLAPSED_BRANCHES, OPEN_BRANCH]) {
          await expect(branchLink(panel, branchName)).toHaveCount(0);
        }
        expect(priorityLinked.pageErrors).toEqual([]);
      } finally {
        await priorityLinked.cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { force: true, recursive: true });
      fs.rmSync(claudeHome, { force: true, recursive: true });
      fs.rmSync(codexHome, { force: true, recursive: true });
    }
  });
});

async function openBranchesLink(
  page: Page,
  { collapsed, group = "repo:asc" }: { collapsed?: string; group?: string }
): Promise<Locator> {
  await page.setViewportSize(DESKTOP_VIEWPORT);
  const params = new URLSearchParams();
  params.append(GROUP_PARAM, group);
  if (collapsed !== undefined) {
    params.append(COLLAPSED_PARAM, collapsed);
  }
  await page.evaluate((hash) => {
    globalThis.location.hash = hash;
  }, `#/branches?${params.toString()}`);
  const panel = activeNavPanel(page, "branches");
  const fatalError = page.getByRole("heading", {
    name: "Something went wrong",
  });
  await expect(panel.or(fatalError)).toBeVisible({ timeout: 30_000 });
  if (await fatalError.isVisible()) {
    throw new Error("Desktop Branches reached the fatal error boundary");
  }
  return panel;
}

function bandHeader(panel: Locator, label: RegExp): Locator {
  return panel
    .getByRole("grid")
    .locator(GROUP_HEADER_ROW)
    .getByRole("button", { name: label })
    .and(panel.page().locator("[aria-expanded]"));
}

function hashParams(page: Page): URLSearchParams {
  const hash = new URL(page.url()).hash;
  return new URLSearchParams(hash.slice(hash.indexOf("?") + 1));
}

function branchLink(panel: Locator, branchName: string): Locator {
  return panel.getByRole("link", { exact: true, name: branchName });
}
