import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { BRANCHES_LIST_LOADING_LABEL } from "@repo/app/branches/lib/branches-list-loading-labels.ts";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action.ts";
import { GITHUB_CONNECT_COPY } from "@repo/app/github/lib/github-connect-copy.ts";
import { MY_TASKS_RECENCY_SHOW_ALL_LABEL } from "@repo/app/my-tasks/lib/my-tasks-recency-window.ts";
import { LIST_TOOLBAR_FILTER_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import {
  ARTIFACT_DETAIL_TAB_LABELS,
  ArtifactDetailTab,
} from "@repo/app/shared/lib/artifact-detail-tab.ts";
import {
  closeFilterPanel,
  openFilterFieldMenu,
} from "../../../../e2e/helpers/table-toolbar-popover.ts";
import { headlineCard } from "./helpers/branches-cloud-fixture";
import {
  armBranchesPageDataGate,
  readHeldBranchesPageData,
  rejectHeldBranchesPageData,
} from "./helpers/branches-page-data-gate";
import {
  activeNavPanel,
  breadcrumbParentLink,
  DesktopDateRangeLabel,
  gotoHash,
  gotoNavSettled,
  launchDesktopApp,
  openDetailFromList,
  selectDesktopDateRange,
} from "./helpers/desktop-app";
import {
  seedNoPullRequestBranch,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const FIRST_REPOSITORY = "acme/roadrunner";
const SECOND_REPOSITORY = "acme/coyote";

const FIRST_REPOSITORY_OPTION = "roadrunner";
const FIRST_BRANCH = "feature/iss-9747-first";
const SECOND_BRANCH = "feature/iss-9747-second";
const BRANCHES_NAV_ID = "branches";
const BRANCHES_REGION = "Branches";
const NAME_FACET_GROUP = "Name";
const REPOSITORY_FACET_GROUP = "Repository";
const NO_MATCHES_TITLE = "No matching branches";
const NO_BRANCHES_TITLE = "No branches yet";
const UNAVAILABLE_TITLE = "Couldn't load branches";
const RETRY_BUTTON = "Retry";

const REGEX_METACHARACTER = /[.*+?^${}()|[\]\\]/g;
const CARD_VALUE_SELECTOR = '[data-slot="card-title"]';

const CONNECT_GITHUB_EXPLANATION =
  GITHUB_CONNECT_COPY[GitHubConnectAction.SignUp].gatedMetricExplanation;

const CONNECT_GITHUB_CONTROL_NAME = new RegExp(
  Object.values(GITHUB_CONNECT_COPY)

    .flatMap((copy) => [copy.ctaLabel, copy.cardCtaLabel ?? copy.ctaLabel])
    .map((label) => label.replace(REGEX_METACHARACTER, "\\$&"))
    .join("|"),
  "i"
);

const BRANCH_DETAILS_TAB =
  ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Artifact];

const BRANCHES_BREADCRUMB = "Branches";

const COMMENTS_RAIL_TOGGLE = /comments rail/i;
const HOUR_MS = 60 * 60 * 1000;
const NON_WORD_RUN = /\W+/g;
const LAUNCHED_TEST_TIMEOUT_MS = 180_000;

const GATED_TEST_TIMEOUT_MS = 240_000;
const FIRST_PAINT_TIMEOUT_MS = 30_000;

test("the launched Branches list separates an empty corpus from a narrowed one", async () => {
  test.setTimeout(LAUNCHED_TEST_TIMEOUT_MS);

  const dirs = fixtureDirectories();
  let launched: Awaited<ReturnType<typeof launchDesktopApp>> | null = null;
  try {
    launched = await launchApp(dirs);
    await waitForBranchesSchema(dirs.userDataDir);
    const emptyOrgPanel = await gotoNavSettled(launched.page, BRANCHES_NAV_ID);
    const emptyOrgList = branchesList(emptyOrgPanel);

    await expect(listText(emptyOrgList, NO_MATCHES_TITLE)).toBeVisible({
      timeout: FIRST_PAINT_TIMEOUT_MS,
    });
    await expect(showAllTimeButton(emptyOrgList)).toBeVisible();
    await expect(listText(emptyOrgList, NO_BRANCHES_TITLE)).toHaveCount(0);

    await selectDesktopDateRange(launched.page, DesktopDateRangeLabel.AllTime);
    await expect(listText(emptyOrgList, NO_BRANCHES_TITLE)).toBeVisible();
    await expect(listText(emptyOrgList, NO_MATCHES_TITLE)).toHaveCount(0);
    await expect(showAllTimeButton(emptyOrgList)).toHaveCount(0);

    await launched.cleanup();
    launched = null;

    await seedBranch(dirs.userDataDir, FIRST_REPOSITORY, FIRST_BRANCH);
    await seedBranch(dirs.userDataDir, SECOND_REPOSITORY, SECOND_BRANCH);

    launched = await launchApp(dirs);
    const panel = await gotoNavSettled(launched.page, BRANCHES_NAV_ID);
    const list = branchesList(panel);

    await selectDesktopDateRange(launched.page, DesktopDateRangeLabel.AllTime);
    await expect(branchLink(list, FIRST_BRANCH)).toBeVisible({
      timeout: FIRST_PAINT_TIMEOUT_MS,
    });
    await expect(branchLink(list, SECOND_BRANCH)).toBeVisible();
    await expect(listText(list, NO_MATCHES_TITLE)).toHaveCount(0);

    await selectFacetOption(
      launched.page,
      REPOSITORY_FACET_GROUP,
      FIRST_REPOSITORY_OPTION
    );
    await expect(branchLink(list, SECOND_BRANCH)).toHaveCount(0);
    await expect(branchLink(list, FIRST_BRANCH)).toBeVisible();

    await selectFacetOption(launched.page, NAME_FACET_GROUP, SECOND_BRANCH);
    await expect(listText(list, NO_MATCHES_TITLE)).toBeVisible();
    await expect(listText(list, NO_BRANCHES_TITLE)).toHaveCount(0);
    await expect(showAllTimeButton(list)).toHaveCount(0);
    await expect(branchLink(list, FIRST_BRANCH)).toHaveCount(0);
    expect(launched.pageErrors).toEqual([]);
  } finally {
    await launched?.cleanup();
    removeFixtureDirectories(dirs);
  }
});

test("a failed launched Branches read outranks the filtered empty", async () => {
  test.setTimeout(GATED_TEST_TIMEOUT_MS);

  const dirs = fixtureDirectories();
  let launched: Awaited<ReturnType<typeof launchDesktopApp>> | null = null;
  try {
    const bootstrap = await launchApp(dirs);
    try {
      await waitForBranchesSchema(dirs.userDataDir);
    } finally {
      await bootstrap.cleanup();
    }
    await seedBranch(dirs.userDataDir, FIRST_REPOSITORY, FIRST_BRANCH);
    await seedBranch(dirs.userDataDir, SECOND_REPOSITORY, SECOND_BRANCH);

    launched = await launchApp(dirs, {
      branchesPageDataGate: true,
    });

    await gotoHash(
      launched.page,
      `/${BRANCHES_NAV_ID}?repo=${encodeURIComponent(FIRST_REPOSITORY)}`
    );
    const panel = activeNavPanel(launched.page, BRANCHES_NAV_ID);
    await expect(panel).toBeVisible({ timeout: FIRST_PAINT_TIMEOUT_MS });
    const list = branchesList(panel);
    await expect(branchLink(list, FIRST_BRANCH)).toBeVisible({
      timeout: FIRST_PAINT_TIMEOUT_MS,
    });

    await expect(branchLink(list, SECOND_BRANCH)).toHaveCount(0);

    await launched.page.clock.install();
    await armBranchesPageDataGate(launched.app);
    await selectDesktopDateRange(
      launched.page,
      DesktopDateRangeLabel.Last30Days
    );
    await expect(listText(list, BRANCHES_LIST_LOADING_LABEL)).toBeVisible({
      timeout: FIRST_PAINT_TIMEOUT_MS,
    });
    await expect(listText(list, NO_MATCHES_TITLE)).toHaveCount(0);
    await expect(listText(list, NO_BRANCHES_TITLE)).toHaveCount(0);
    await expect(listText(list, UNAVAILABLE_TITLE)).toHaveCount(0);

    await launched.page.clock.fastForward(31_000);
    await expect(retryButton(list)).toHaveCount(0);
    await expect(listText(list, UNAVAILABLE_TITLE)).toHaveCount(0);
    await rejectHeldPageData(launched.app);

    await expect(listText(list, UNAVAILABLE_TITLE)).toBeVisible({
      timeout: FIRST_PAINT_TIMEOUT_MS,
    });
    await expect(retryButton(list)).toBeVisible();
    await expect(listText(list, NO_MATCHES_TITLE)).toHaveCount(0);
    await expect(listText(list, NO_BRANCHES_TITLE)).toHaveCount(0);
    await expect(listText(list, BRANCHES_LIST_LOADING_LABEL)).toHaveCount(0);
    await expect(branchLink(list, FIRST_BRANCH)).toHaveCount(0);
  } finally {
    await launched?.cleanup();
    removeFixtureDirectories(dirs);
  }
});

test("a credential-less reader's launched Branches list renders its corpus", async () => {
  test.setTimeout(LAUNCHED_TEST_TIMEOUT_MS);

  const dirs = fixtureDirectories();
  let launched: Awaited<ReturnType<typeof launchDesktopApp>> | null = null;
  try {
    const bootstrap = await launchApp(dirs, { env: GUEST_ENV });
    try {
      await waitForBranchesSchema(dirs.userDataDir);
    } finally {
      await bootstrap.cleanup();
    }
    await seedBranch(dirs.userDataDir, FIRST_REPOSITORY, FIRST_BRANCH);
    await seedBranch(dirs.userDataDir, SECOND_REPOSITORY, SECOND_BRANCH);

    launched = await launchApp(dirs, { env: GUEST_ENV });

    expect(
      await launched.app.evaluate(() => process.env.CLOSEDLOOP_API_KEY)
    ).toBe(BLANK_CREDENTIAL);
    const panel = await gotoNavSettled(launched.page, BRANCHES_NAV_ID);
    const list = branchesList(panel);
    await selectDesktopDateRange(launched.page, DesktopDateRangeLabel.AllTime);

    await expect(branchLink(list, FIRST_BRANCH)).toBeVisible({
      timeout: FIRST_PAINT_TIMEOUT_MS,
    });
    await expect(branchLink(list, SECOND_BRANCH)).toBeVisible();

    await expect(listText(list, UNAVAILABLE_TITLE)).toHaveCount(0);
    await expect(retryButton(list)).toHaveCount(0);
    await expect(listText(list, NO_BRANCHES_TITLE)).toHaveCount(0);
    await expect(listText(list, NO_MATCHES_TITLE)).toHaveCount(0);

    await expect(
      headlineCard(launched.page).locator(CARD_VALUE_SELECTOR)
    ).toHaveText(String([FIRST_BRANCH, SECOND_BRANCH].length), {
      timeout: FIRST_PAINT_TIMEOUT_MS,
    });

    await expect(
      headlineCard(launched.page).getByRole("button", {
        name: CONNECT_GITHUB_CONTROL_NAME,
      })
    ).toHaveCount(0);

    await openDetailFromList(
      launched.page,
      branchLink(list, FIRST_BRANCH),
      BRANCHES_BREADCRUMB
    );
    await expect(
      launched.page
        .getByRole("tab", { exact: true, name: BRANCH_DETAILS_TAB })
        .first()
    ).toBeVisible({ timeout: FIRST_PAINT_TIMEOUT_MS });
    await expectNoConnectGitHubAsk(launched.page, {
      button: launched.page
        .getByRole("button", { name: COMMENTS_RAIL_TOGGLE })
        .first(),
      link: breadcrumbParentLink(launched.page, BRANCHES_BREADCRUMB),
    });

    expect(launched.pageErrors).toEqual([]);
  } finally {
    await launched?.cleanup();
    removeFixtureDirectories(dirs);
  }
});

const BLANK_CREDENTIAL = "";
const GUEST_ENV: Readonly<Record<string, string>> = {
  CLOSEDLOOP_API_KEY: BLANK_CREDENTIAL,
};

function branchesList(panel: Locator): Locator {
  return panel.getByRole("region", { name: BRANCHES_REGION });
}

function listText(list: Locator, text: string): Locator {
  return list.getByText(text, { exact: true });
}

function showAllTimeButton(list: Locator): Locator {
  return list.getByRole("button", { name: MY_TASKS_RECENCY_SHOW_ALL_LABEL });
}

function branchLink(list: Locator, name: string): Locator {
  return list.getByRole("link", { exact: true, name });
}

function retryButton(list: Locator): Locator {
  return list
    .getByRole("alert")
    .filter({ hasText: UNAVAILABLE_TITLE })
    .getByRole("button", { name: RETRY_BUTTON });
}

/**
 * Select one option in a Filter panel field submenu, reached through Add
 * filter. The options are plain `menuitem`s and a multi-select facet keeps the
 * menu open, so the panel is closed before the caller reads the list: Radix
 * `aria-hidden`s the page behind an open dropdown, which would make a list
 * query resolve to nothing whether or not the selection ever reached the view.
 */
async function selectFacetOption(
  page: Page,
  group: string,
  option: string
): Promise<void> {
  const fields = await openFilterFieldMenu(page, LIST_TOOLBAR_FILTER_LABEL);
  await fields.getByRole("menuitem", { name: group }).click();
  await page.getByRole("menuitem", { name: option }).click();
  await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);
}

async function rejectHeldPageData(
  app: Parameters<typeof readHeldBranchesPageData>[0]
): Promise<void> {
  await expect
    .poll(async () => (await readHeldBranchesPageData(app)).length)
    .toBeGreaterThan(0);
  for (const entry of await readHeldBranchesPageData(app)) {
    await rejectHeldBranchesPageData(app, entry.id);
  }
}

async function seedBranch(
  userDataDir: string,
  repoFullName: string,
  branchName: string
): Promise<void> {
  await seedNoPullRequestBranch(userDataDir, {
    activityAt: new Date(Date.now() - HOUR_MS).toISOString(),
    branchName,
    repoFullName,
    sessionId: `iss-9747-${branchName.replace(NON_WORD_RUN, "-")}`,
  });
}

function launchApp(
  dirs: FixtureDirectories,
  options: Readonly<{
    branchesPageDataGate?: boolean;
    env?: Readonly<Record<string, string>>;
  }> = {}
) {
  return launchDesktopApp({
    branchesPageDataGate: options.branchesPageDataGate,
    env: {
      CLAUDE_HOME: dirs.claudeHome,
      CODEX_HOME: dirs.codexHome,
      ...options.env,
    },
    keepUserDataDir: true,
    revealWindow: false,
    userDataDir: dirs.userDataDir,
  });
}

function fixtureDirectories() {
  return {
    claudeHome: fs.mkdtempSync(path.join(os.tmpdir(), "iss-9747-claude-")),
    codexHome: fs.mkdtempSync(path.join(os.tmpdir(), "iss-9747-codex-")),
    userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), "iss-9747-udd-")),
  };
}

type FixtureDirectories = ReturnType<typeof fixtureDirectories>;

function removeFixtureDirectories(dirs: FixtureDirectories): void {
  fs.rmSync(dirs.userDataDir, { force: true, recursive: true });
  fs.rmSync(dirs.claudeHome, { force: true, recursive: true });
  fs.rmSync(dirs.codexHome, { force: true, recursive: true });
}

async function expectNoConnectGitHubAsk(
  scope: Page | Locator,
  presence: Readonly<{ button: Locator; link: Locator }>
): Promise<void> {
  await expect(presence.button).toBeVisible();
  await expect(presence.link).toBeVisible();
  await expect(scope.getByText(CONNECT_GITHUB_EXPLANATION)).toHaveCount(0);
  await expect(
    scope.getByRole("button", { name: CONNECT_GITHUB_CONTROL_NAME })
  ).toHaveCount(0);
  await expect(
    scope.getByRole("link", { name: CONNECT_GITHUB_CONTROL_NAME })
  ).toHaveCount(0);
}
