import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  LIST_TOOLBAR_FILTER_LABEL,
  LIST_TOOLBAR_SEARCH_LABEL,
} from "@repo/app/shared/components/list-toolbar-copy.ts";
import { openFilterFieldMenu } from "../../../../e2e/helpers/table-toolbar-popover";
import { AGENTS_LOCAL_DATE_WINDOW_FLAG_KEY } from "../../../../packages/api/src/types/agents-local-date-window-flag";
import {
  DesktopDateRangeLabel,
  gotoNav,
  launchDesktopApp,
  seedDesktopFeatureFlags,
  selectDesktopDateRange,
  waitForLocalAgentComponentList,
} from "./helpers/desktop-app";
import { mergeE2eFeatureFlagAssignment } from "./helpers/e2e-feature-flag-assignment-seed";
import {
  type AgentComponentUsageCorpus,
  seedAgentComponentUsage,
} from "./helpers/seed-agent-component-usage-db";
import { waitForAgentComponentsSchema } from "./helpers/seed-agent-components-db";

const BOUNDED_PAGE_DATA_FLAG_KEY = "agents-bounded-page-data";

const AGENTS_SEARCH_LABEL = LIST_TOOLBAR_SEARCH_LABEL;
const DESKTOP_VIEWPORT = { height: 900, width: 1380 };
const MOUNT_TIMEOUT_MS = 30_000;

const DAY_MS = 24 * 60 * 60 * 1000;
const IN_WINDOW_DAYS_AGO = 2;
const PRIOR_DAYS_AGO = 45;
const NOW_MS = Date.now();
const IN_WINDOW_ISO = new Date(
  NOW_MS - IN_WINDOW_DAYS_AGO * DAY_MS
).toISOString();
const PRIOR_ISO = new Date(NOW_MS - PRIOR_DAYS_AGO * DAY_MS).toISOString();

const IN_WINDOW_KEY = "iss6888-in-window";
const IDLE_KEYS = ["iss6888-idle-a", "iss6888-idle-b"] as const;

const sourceOption = (key: string) => new RegExp(`^subagent:${key}\\b`);

const SOURCE_FACET_GROUP = /^Source/;

const DELTA_CAPTION = "vs prev 30 days";
const DELTA_MAGNITUDE = "50%";

function corpusAt(
  keys: readonly string[],
  label: string
): AgentComponentUsageCorpus {
  return {
    components: keys.map((key, index) => ({
      id: key,
      key,
      name: `ISS-6888 ${label} ${index}`,
      usage: [{ invocations: index + 1, sessionId: `${key}-session` }],
    })),
    sessions: keys.map((key) => ({
      costUsd: 10,
      linesAdded: 100,
      linesRemoved: 0,
      name: `ISS-6888 ${label} session`,
      sessionId: `${key}-session`,
    })),
  };
}

function componentsCard(page: Page) {
  return page
    .getByRole("button", { name: "About Components" })
    .locator("xpath=ancestor::*[@data-slot='card'][1]");
}

async function withSeededDesktop(
  dateWindowEnabled: boolean,
  run: (page: Page) => Promise<void>
): Promise<void> {
  const prefix = "iss-6888-gate";
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));
  const seedGates = (dir: string) => {
    seedDesktopFeatureFlags(dir, { [BOUNDED_PAGE_DATA_FLAG_KEY]: true });
    mergeE2eFeatureFlagAssignment(dir, {
      [AGENTS_LOCAL_DATE_WINDOW_FLAG_KEY]: dateWindowEnabled,
      [BOUNDED_PAGE_DATA_FLAG_KEY]: true,
    });
  };

  try {
    const first = await launchDesktopApp({
      beforeLaunch: seedGates,
      env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForAgentComponentsSchema(userDataDir);
    } finally {
      await first.cleanup();
    }

    await seedAgentComponentUsage(
      userDataDir,
      corpusAt([IN_WINDOW_KEY], "in"),
      {
        observedAt: IN_WINDOW_ISO,
      }
    );
    await seedAgentComponentUsage(userDataDir, corpusAt(IDLE_KEYS, "idle"), {
      observedAt: PRIOR_ISO,
    });

    const { page, cleanup } = await launchDesktopApp({
      beforeLaunch: seedGates,
      env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await page.setViewportSize(DESKTOP_VIEWPORT);
      await run(page);
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
}

async function openAgentsInThirtyDayWindow(page: Page): Promise<void> {
  await waitForLocalAgentComponentList(page);
  await gotoNav(page, "agents");
  await expect(page.getByLabel(AGENTS_SEARCH_LABEL)).toBeVisible({
    timeout: MOUNT_TIMEOUT_MS,
  });
  await selectDesktopDateRange(page, DesktopDateRangeLabel.Last30Days);
  await expect(componentsCard(page)).toContainText("1", {
    timeout: MOUNT_TIMEOUT_MS,
  });
}

async function openSourceFacet(page: Page): Promise<void> {
  const fields = await openFilterFieldMenu(page, LIST_TOOLBAR_FILTER_LABEL);
  await fields.getByRole("menuitem", { name: SOURCE_FACET_GROUP }).click();
}

test.describe("Agents date-window gate, through the launched app (ISS-6888)", () => {
  test("OPEN: the summary cards compare against the preceding window and idle sources keep their options", async () => {
    test.setTimeout(180_000);
    await withSeededDesktop(true, async (page) => {
      await openAgentsInThirtyDayWindow(page);

      const card = componentsCard(page);
      await expect(card).toContainText(DELTA_CAPTION, {
        timeout: MOUNT_TIMEOUT_MS,
      });
      await expect(card).toContainText(DELTA_MAGNITUDE);

      await openSourceFacet(page);
      await expect(
        page.getByRole("menuitem", { name: sourceOption(IN_WINDOW_KEY) })
      ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      for (const key of IDLE_KEYS) {
        await expect(
          page.getByRole("menuitem", { name: sourceOption(key) })
        ).toBeVisible();
      }
      await page.keyboard.press("Escape");
    });
  });

  test("CLOSED: no delta is rendered at all, and the facet menu narrows to the window", async () => {
    test.setTimeout(180_000);
    await withSeededDesktop(false, async (page) => {
      await openAgentsInThirtyDayWindow(page);

      const card = componentsCard(page);
      await expect(card).toContainText("matched by the current filters", {
        timeout: MOUNT_TIMEOUT_MS,
      });
      await expect(card).not.toContainText(DELTA_CAPTION);
      await expect(card).not.toContainText("%");

      await openSourceFacet(page);
      await expect(
        page.getByRole("menuitem", { name: sourceOption(IN_WINDOW_KEY) })
      ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      for (const key of IDLE_KEYS) {
        await expect(
          page.getByRole("menuitem", { name: sourceOption(key) })
        ).toHaveCount(0);
      }
      await page.keyboard.press("Escape");
    });
  });
});
