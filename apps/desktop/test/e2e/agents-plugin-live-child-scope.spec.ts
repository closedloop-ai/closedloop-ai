import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import {
  gotoNav,
  launchDesktopApp,
  waitForLocalAgentComponentList,
} from "./helpers/desktop-app";
import {
  type AgentComponentUsageCorpus,
  seedAgentComponentUsage,
} from "./helpers/seed-agent-component-usage-db";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";

const DESKTOP_VIEWPORT = { height: 900, width: 1380 };

const MOUNT_TIMEOUT_MS = 30_000;

const AGENTS_SEARCH_LABEL = LIST_TOOLBAR_SEARCH_LABEL;

const PACK_KEY = "iss-6180-pack";

const PLUGIN_COMPONENT_NAME = "iss-6180-review-toolkit";
const LIVE_CHILD_NAME = "iss-6180-live-skill";

const DEAD_CHILD_NAME = "iss-6180-dead-mcp";

const SEEDED_SEARCH_NEEDLE = "iss-6180-";

const LIVE_CHILD_INVOCATIONS = 30;
const DEAD_CHILD_INVOCATIONS = 7;

const PLUGIN_LIVE_ROLLUP_TOTAL = String(LIVE_CHILD_INVOCATIONS);

const SEEDED_CORPUS: AgentComponentUsageCorpus = {
  components: [
    {
      id: "iss-6180-plugin",
      key: PACK_KEY,
      kind: "plugin",
      name: PLUGIN_COMPONENT_NAME,
      usage: [],
    },
    {
      id: "iss-6180-live-child",
      key: LIVE_CHILD_NAME,
      kind: "skill",
      name: LIVE_CHILD_NAME,
      packId: PACK_KEY,
      usage: [
        {
          invocations: LIVE_CHILD_INVOCATIONS,
          sessionId: "iss-6180-live-session",
        },
      ],
    },
    {
      id: "iss-6180-dead-child",
      key: DEAD_CHILD_NAME,
      kind: "mcp",
      name: DEAD_CHILD_NAME,
      packId: PACK_KEY,
      uninstalledAt: "2026-07-01T00:00:00.000Z",
      usage: [
        {
          invocations: DEAD_CHILD_INVOCATIONS,
          sessionId: "iss-6180-dead-session",
        },
      ],
    },
  ],
  sessions: [
    {
      costUsd: 4,
      name: "ISS-6180 live session",
      sessionId: "iss-6180-live-session",
    },
    {
      costUsd: 2,
      name: "ISS-6180 dead session",
      sessionId: "iss-6180-dead-session",
    },
  ],
};

test.describe("Agents plugin rollup, live-inventory child scope (ISS-6180)", () => {
  test("excludes a tombstoned child from the plugin total and renders its usage once", async () => {
    test.setTimeout(180_000);

    await withSeededDesktopProfile("iss-6180", async (page) => {
      await openSeededAgentsCatalog(page);

      await expectSeededRowsVisible(page);

      await expect(invocationsCell(page, PLUGIN_COMPONENT_NAME)).toHaveText(
        PLUGIN_LIVE_ROLLUP_TOTAL
      );

      await expect(invocationsCell(page, DEAD_CHILD_NAME)).toHaveText(
        String(DEAD_CHILD_INVOCATIONS)
      );
      await expect(invocationsCell(page, LIVE_CHILD_NAME)).toHaveText(
        String(LIVE_CHILD_INVOCATIONS)
      );

      await expect(
        page.getByRole("row").filter({ hasText: DEAD_CHILD_NAME })
      ).toHaveCount(1);
    });
  });
});

async function openSeededAgentsCatalog(page: Page): Promise<void> {
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS);
  await gotoNav(page, "agents");
  const search = page.getByLabel(AGENTS_SEARCH_LABEL);
  await expect(search).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
  await search.fill(SEEDED_SEARCH_NEEDLE);
}

async function expectSeededRowsVisible(page: Page): Promise<void> {
  for (const name of [
    PLUGIN_COMPONENT_NAME,
    LIVE_CHILD_NAME,
    DEAD_CHILD_NAME,
  ]) {
    await expect(
      page.getByRole("row").filter({ hasText: name }).first()
    ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
  }
}

function invocationsCell(page: Page, componentName: string): Locator {
  return page
    .getByRole("row")
    .filter({ hasText: componentName })
    .locator('[role="gridcell"][data-column-id="invocations"] .tabular-nums');
}

async function withSeededDesktopProfile(
  prefix: string,
  run: (page: Page) => Promise<void>
): Promise<void> {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));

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

    await seedAgentComponentUsage(userDataDir, SEEDED_CORPUS);

    const { page, cleanup } = await launchDesktopApp({
      env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await run(page);
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { force: true, recursive: true });
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
  }
}
