import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { ARTIFACT_STATUS_DETAIL } from "@repo/api/src/types/artifact-status.ts";
import { ARTIFACT_STATUS_DETAIL_LABELS } from "@repo/api/src/types/artifact-status-display.ts";
import {
  SESSION_STATUS,
  type SessionStatus,
} from "@repo/api/src/types/session-status.ts";
import { LIST_TOOLBAR_FILTER_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import {
  closeFilterPanel,
  openFilterFieldMenu,
} from "../../../../e2e/helpers/table-toolbar-popover.ts";
import { dragAcrossGridRows } from "../../../../packages/app/shared/__tests__/grid-pointer-e2e.ts";
import {
  breadcrumbNav,
  breadcrumbParentLink,
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoNav,
  launchDesktopApp,
} from "./helpers/desktop-app";
import {
  mapInactiveLinuxCiWindow,
  selectInactiveLinuxCiMapping,
} from "./helpers/inactive-linux-ci-window";
import {
  type SessionListSeed,
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SESSIONS_COST_CARD_LABEL = "Cost";

test.describe("Sessions list (DB-direct seed, FEA-2939)", () => {
  test("ISS-13479 AC-002 AC-003 AC-007 seeded Sessions range drag, open detail, and navigate back", async () => {
    test.setTimeout(180_000);
    const seededSessions = createSeededSessions();
    const targetSession = seededSessions[TARGET_SESSION_INDEX];

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-sessions-dbseed-claude-")
    );

    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-sessions-dbseed-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-sessions-dbseed-udd-")
    );

    try {
      const first = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await waitForBranchesSchema(userDataDir);
      } finally {
        await first.cleanup();
      }

      await seedSessionsList(userDataDir, seededSessions);

      const { app, page, pageErrors, cleanup } = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });

      try {
        await gotoNav(page, "sessions");

        await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);

        for (const session of seededSessions) {
          await expect(
            page.getByRole("link", { name: session.name })
          ).toBeVisible({ timeout: 30_000 });
        }

        await expect(
          page.getByRole("button", {
            name: `About ${SESSIONS_COST_CARD_LABEL}`,
          })
        ).toBeVisible({ timeout: 30_000 });

        await mapInactiveLinuxCiWindow(
          app,
          page,
          selectInactiveLinuxCiMapping(
            { platform: process.platform, env: process.env },
            true
          )
        );

        const sessionRows = page.locator(
          '[data-grid-row-id]:visible:not([data-grid-row-id^="__grid-chrome__"])'
        );
        const firstRow = sessionRows.nth(0);
        const secondRow = sessionRows.nth(1);
        await expect(firstRow).toBeVisible();
        await expect(secondRow).toBeVisible();
        await expect(firstRow).toHaveAttribute("draggable", "false");
        await dragAcrossGridRows(page, firstRow, secondRow);
        await expect(firstRow).toHaveAttribute("aria-selected", "true");
        await expect(secondRow).toHaveAttribute("aria-selected", "true");

        await assertSessionsFilterAndViewControls(page, seededSessions);

        const visibleSessionLinkNames = await visibleSeededSessionLinkNames(
          page,
          seededSessions
        );
        expect(visibleSessionLinkNames).toContain(targetSession.name);
        expect(visibleSessionLinkNames[0]).toBeDefined();
        expect(visibleSessionLinkNames[0]).not.toBe(targetSession.name);

        await page.getByRole("link", { name: targetSession.name }).click();

        const backLink = breadcrumbParentLink(page, "Sessions");
        await expect(backLink).toBeVisible({ timeout: 30_000 });
        await expect(
          breadcrumbNav(page).locator('[aria-current="page"]')
        ).toHaveText(targetSession.name);

        await expect
          .poll(() => page.evaluate(() => window.location.hash), {
            timeout: 15_000,
          })
          .toContain(`/sessions/${targetSession.sessionId}`);

        await backLink.click();
        await expect(backLink).toHaveCount(0, { timeout: 15_000 });
        await expect(
          page.getByRole("link", { name: targetSession.name })
        ).toBeVisible();

        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(claudeHome, { recursive: true, force: true });
      fs.rmSync(codexHome, { recursive: true, force: true });
    }
  });

  test("Repository facet: options match resolved repos and filter the rows", async () => {
    test.setTimeout(180_000);

    const gitRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-sessions-repofacet-git-")
    );
    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-sessions-repofacet-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-sessions-repofacet-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-sessions-repofacet-udd-")
    );

    const liveRepoCwd = path.join(gitRoot, "live-worktree");
    initGitRepoWithOrigin(
      liveRepoCwd,
      `git@github.com:${REPO_FACET_LIVE_FULL_NAME}.git`
    );

    const deletedWorktreeCwd = path.join(gitRoot, "deleted-worktree");

    const staleWorktreeCwd = path.join(gitRoot, "stale-worktree");

    const seededSessions = createRepoFacetSessions({
      liveRepoCwd,
      deletedWorktreeCwd,
      staleWorktreeCwd,
    });

    try {
      const first = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await waitForBranchesSchema(userDataDir);
      } finally {
        await first.cleanup();
      }

      await seedSessionsList(userDataDir, seededSessions);

      const { app, page, pageErrors, cleanup } = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });

      try {
        await gotoNav(page, "sessions");
        await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);

        for (const session of seededSessions) {
          await expect(
            page.getByRole("link", { name: session.name })
          ).toBeVisible({ timeout: 30_000 });
        }

        await mapInactiveLinuxCiWindow(
          app,
          page,
          selectInactiveLinuxCiMapping(
            { platform: process.platform, env: process.env },
            true
          )
        );

        await assertRepositoryFacetOptions(page);
        await assertRepositoryFacetFilters(page, seededSessions);

        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(claudeHome, { recursive: true, force: true });
      fs.rmSync(codexHome, { recursive: true, force: true });
      fs.rmSync(gitRoot, { recursive: true, force: true });
    }
  });
});

type NamedSessionListSeed = Omit<SessionListSeed, "status"> & {
  name: string;
  status: SessionStatus;
};

const SESSION_SEED_DEFINITIONS = [
  {
    sessionId: "fea-2939-sessions-alpha",
    name: "fea-2939 sessions alpha",
    status: SESSION_STATUS.INACTIVE,
  },
  {
    sessionId: "fea-2939-sessions-bravo",
    name: "fea-2939 sessions bravo",
    status: SESSION_STATUS.ACTIVE,
  },
  {
    sessionId: "fea-2939-sessions-charlie",
    name: "fea-2939 sessions charlie",
    status: SESSION_STATUS.INACTIVE,
  },
] as const satisfies readonly Pick<
  NamedSessionListSeed,
  "name" | "sessionId" | "status"
>[];
const TARGET_SESSION_INDEX = 2;
const SEED_TIME_STEP_MS = 60_000;
const STATUS_FACET_MENUITEM_NAME = /^Status/;

function createSeededSessions(): NamedSessionListSeed[] {
  const completedUtcDay = new Date();
  completedUtcDay.setUTCHours(12, 0, 0, 0);
  completedUtcDay.setUTCDate(completedUtcDay.getUTCDate() - 1);
  const completedUtcDayMs = completedUtcDay.getTime();
  const currentTimeMs = Date.now();

  return SESSION_SEED_DEFINITIONS.map((session, index) => {
    const baseTimeMs =
      session.status === SESSION_STATUS.ACTIVE
        ? currentTimeMs
        : completedUtcDayMs;
    const timestamp = new Date(
      baseTimeMs - index * SEED_TIME_STEP_MS
    ).toISOString();
    return {
      ...session,
      at: timestamp,

      endedAt: session.status === SESSION_STATUS.ACTIVE ? null : undefined,
      lastActivityAt: timestamp,
    };
  });
}

function visibleSeededSessionLinkNames(
  page: Page,
  sessions: NamedSessionListSeed[]
): Promise<string[]> {
  return page.locator("a:visible").evaluateAll(
    (links, names: string[]) =>
      links
        .map((link) => link.textContent?.trim() ?? "")
        .filter((name) => names.includes(name)),
    sessions.map((session) => session.name)
  );
}

async function assertSessionsFilterAndViewControls(
  page: Page,
  sessions: NamedSessionListSeed[]
): Promise<void> {
  const fields = await openFilterFieldMenu(page, LIST_TOOLBAR_FILTER_LABEL);

  for (const group of [
    "Status",
    "Autonomy",
    "Harness",
    "Model",
    "Cost",
    "Repository",
  ]) {
    await expect(page.getByRole("menuitem", { name: group })).toBeVisible();
  }

  await fields.getByRole("menuitem", { name: "Status" }).click();

  await expect(
    page.getByRole("menuitem", { name: RUNNING_OPTION, exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: COMPLETED_OPTION, exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: FAILED_OPTION, exact: true })
  ).toBeVisible();

  await page
    .getByRole("menuitem", { name: COMPLETED_OPTION, exact: true })
    .click();
  await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);
  await expect(
    page.getByRole("link", { name: sessions[0]?.name ?? "" })
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: sessions[1]?.name ?? "" })
  ).toHaveCount(0);

  const failedFields = await openFilterFieldMenu(
    page,
    LIST_TOOLBAR_FILTER_LABEL
  );
  await failedFields
    .getByRole("menuitem", { name: STATUS_FACET_MENUITEM_NAME })
    .click();

  await page
    .getByRole("menuitem", { name: COMPLETED_OPTION, exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: FAILED_OPTION, exact: true })
    .click();
  await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);

  await expect(
    page.getByText("No matching sessions", { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText(
      "No sessions match the current filters. Try clearing or widening a filter."
    )
  ).toBeVisible();

  const clearFields = await openFilterFieldMenu(
    page,
    LIST_TOOLBAR_FILTER_LABEL
  );
  await clearFields
    .getByRole("menuitem", { name: STATUS_FACET_MENUITEM_NAME })
    .click();

  await page
    .getByRole("menuitem", { name: FAILED_OPTION, exact: true })
    .click();
  await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);
  for (const session of sessions) {
    await expect(page.getByRole("link", { name: session.name })).toBeVisible();
  }
}

const REPO_FACET_LIVE_FULL_NAME = "acme/live-repo";
const REPO_FACET_STORED_FULL_NAME = "acme/stored-repo";

const REPO_FACET_STALE_FULL_NAME = "acme/stale-repo";
const REPO_FACET_MENUITEM_NAME = /^Repository/;

const REPO_FACET_LIVE_OPTION_NAME = /^live-repo\b/;
const REPO_FACET_STORED_OPTION_NAME = /^stored-repo\b/;
const REPO_FACET_STALE_OPTION_NAME = /^stale-repo\b/;

type RepoFacetPaths = {
  liveRepoCwd: string;
  deletedWorktreeCwd: string;
  staleWorktreeCwd: string;
};

function createRepoFacetSessions(
  paths: RepoFacetPaths
): NamedSessionListSeed[] {
  const now = Date.now();
  const at = (index: number): string =>
    new Date(now - index * SEED_TIME_STEP_MS).toISOString();

  return [
    {
      sessionId: "fea-4299-repo-resolved",
      name: "fea-4299 repo resolved",
      status: SESSION_STATUS.INACTIVE,
      cwd: paths.liveRepoCwd,
      repoFullName: null,
      at: at(0),
      lastActivityAt: at(0),
    },
    {
      sessionId: "fea-4299-repo-stale-stored",
      name: "fea-4299 repo stale stored",
      status: SESSION_STATUS.INACTIVE,
      cwd: paths.staleWorktreeCwd,
      repoFullName: REPO_FACET_STALE_FULL_NAME,
      at: at(1),
      lastActivityAt: at(1),
    },
    {
      sessionId: "fea-4299-repo-stored-only",
      name: "fea-4299 repo stored only",
      status: SESSION_STATUS.ACTIVE,
      cwd: paths.deletedWorktreeCwd,
      repoFullName: REPO_FACET_STORED_FULL_NAME,
      at: at(2),

      endedAt: null,
      lastActivityAt: at(2),
    },
    {
      sessionId: "fea-4299-repo-unknown",
      name: "fea-4299 repo unknown",
      status: SESSION_STATUS.INACTIVE,
      cwd: null,
      repoFullName: null,
      at: at(3),
      lastActivityAt: at(3),
    },
  ];
}

function initGitRepoWithOrigin(repoPath: string, originUrl: string): void {
  fs.mkdirSync(repoPath, { recursive: true });
  const git = (args: string[]): void => {
    execFileSync("git", args, { cwd: repoPath, stdio: "pipe" });
  };
  git(["init"]);
  git(["remote", "add", "origin", originUrl]);
}

async function assertRepositoryFacetOptions(page: Page): Promise<void> {
  const fields = await openFilterFieldMenu(page, LIST_TOOLBAR_FILTER_LABEL);
  await fields
    .getByRole("menuitem", { name: REPO_FACET_MENUITEM_NAME })
    .click();

  await expect(
    page.getByRole("menuitem", { name: REPO_FACET_LIVE_OPTION_NAME })
  ).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: REPO_FACET_STORED_OPTION_NAME })
  ).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: REPO_FACET_STALE_OPTION_NAME })
  ).toBeVisible();
  await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);
}

async function assertRepositoryFacetFilters(
  page: Page,
  sessions: NamedSessionListSeed[]
): Promise<void> {
  const [resolved, staleStored, storedOnly, unknown] = sessions;

  await selectRepositoryOption(page, REPO_FACET_LIVE_OPTION_NAME);
  await expect(
    page.getByRole("link", { name: resolved?.name ?? "" })
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: staleStored?.name ?? "" })
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: storedOnly?.name ?? "" })
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: unknown?.name ?? "" })
  ).toHaveCount(0);

  await selectRepositoryOption(page, REPO_FACET_LIVE_OPTION_NAME);
  await selectRepositoryOption(page, REPO_FACET_STALE_OPTION_NAME);
  await expect(
    page.getByRole("link", { name: staleStored?.name ?? "" })
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: resolved?.name ?? "" })
  ).toHaveCount(0);

  await selectRepositoryOption(page, REPO_FACET_STALE_OPTION_NAME);
  await selectRepositoryOption(page, REPO_FACET_STORED_OPTION_NAME);
  await expect(
    page.getByRole("link", { name: storedOnly?.name ?? "" })
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: resolved?.name ?? "" })
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: staleStored?.name ?? "" })
  ).toHaveCount(0);

  const fields = await openFilterFieldMenu(page, LIST_TOOLBAR_FILTER_LABEL);
  await fields
    .getByRole("menuitem", { name: STATUS_FACET_MENUITEM_NAME })
    .click();
  await page
    .getByRole("menuitem", { name: COMPLETED_OPTION, exact: true })
    .click();
  await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);
  await expect(
    page.getByText("No matching sessions", { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText(
      "No sessions match the current filters. Try clearing or widening a filter."
    )
  ).toBeVisible();
}

async function selectRepositoryOption(
  page: Page,
  optionName: RegExp
): Promise<void> {
  const fields = await openFilterFieldMenu(page, LIST_TOOLBAR_FILTER_LABEL);
  await fields
    .getByRole("menuitem", { name: REPO_FACET_MENUITEM_NAME })
    .click();
  await page.getByRole("menuitem", { name: optionName }).click();
  await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);
}

const RUNNING_OPTION =
  ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionRunning];
const COMPLETED_OPTION =
  ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionCompleted];
const FAILED_OPTION =
  ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionFailed];
