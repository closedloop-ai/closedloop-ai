import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { invocationsDerivation } from "@repo/api/src/utils/agent-component-summary-aggregate.ts";
import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import {
  gotoNav,
  launchDesktopApp,
  seedDesktopFeatureFlags,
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

const PACK_KEY = "iss-5534-pack";

const PLUGIN_COMPONENT_NAME = "iss-5534-review-toolkit";
const SKILL_COMPONENT_NAME = "iss-5534-review-skill";
const COMMAND_COMPONENT_NAME = "iss-5534-commit-command";

const UNRELATED_COMPONENT_NAME = "iss-5534-standalone-orchestrator";

const SEEDED_SEARCH_NEEDLE = "iss-5534-";

const SKILL_INVOCATIONS = 30;
const COMMAND_INVOCATIONS = 20;
const UNRELATED_SUBAGENT_INVOCATIONS = 15;

const PLUGIN_ROLLUP_TOTAL = String(SKILL_INVOCATIONS + COMMAND_INVOCATIONS);

const DEDUPED_TOTAL = String(
  SKILL_INVOCATIONS + COMMAND_INVOCATIONS + UNRELATED_SUBAGENT_INVOCATIONS
);

const _DOUBLE_COUNTED_TOTAL = String(
  2 * (SKILL_INVOCATIONS + COMMAND_INVOCATIONS) + UNRELATED_SUBAGENT_INVOCATIONS
);

const SEEDED_CORPUS: AgentComponentUsageCorpus = {
  sessions: [
    {
      costUsd: 4,
      name: "ISS-5534 review session",
      sessionId: "iss-5534-review-session",
    },
    {
      costUsd: 2,
      name: "ISS-5534 commit session",
      sessionId: "iss-5534-commit-session",
    },
    {
      costUsd: 1,
      name: "ISS-5534 standalone session",
      sessionId: "iss-5534-standalone-session",
    },
  ],
  components: [
    {
      id: "iss-5534-plugin",
      key: PACK_KEY,
      kind: "plugin",
      name: PLUGIN_COMPONENT_NAME,
      usage: [],
    },
    {
      id: "iss-5534-skill",
      key: SKILL_COMPONENT_NAME,
      kind: "skill",
      name: SKILL_COMPONENT_NAME,
      packId: PACK_KEY,
      usage: [
        {
          invocations: SKILL_INVOCATIONS,
          sessionId: "iss-5534-review-session",
        },
      ],
    },
    {
      id: "iss-5534-command",
      key: COMMAND_COMPONENT_NAME,
      kind: "command",
      name: COMMAND_COMPONENT_NAME,
      packId: PACK_KEY,
      usage: [
        {
          invocations: COMMAND_INVOCATIONS,
          sessionId: "iss-5534-commit-session",
        },
      ],
    },
    {
      id: "iss-5534-standalone",
      key: UNRELATED_COMPONENT_NAME,
      kind: "subagent",
      name: UNRELATED_COMPONENT_NAME,
      usage: [
        {
          invocations: UNRELATED_SUBAGENT_INVOCATIONS,
          sessionId: "iss-5534-standalone-session",
        },
      ],
    },
  ],
};

test.describe("Agents Invocations de-duplication, Labs gate ON (ISS-5534)", () => {
  test("counts each invocation once when a plugin and its child rows share the view", async () => {
    test.setTimeout(180_000);

    await withSeededDesktopProfile(
      { flagOn: true, prefix: "iss-5534-on" },
      async (page) => {
        await openSeededAgentsCatalog(page);

        await expectSeededRowsVisible(page);
        await expect(invocationsCell(page, PLUGIN_COMPONENT_NAME)).toHaveText(
          PLUGIN_ROLLUP_TOTAL
        );

        await expect(invocationsCardValue(page)).toHaveText(DEDUPED_TOTAL);

        await expect(await openInvocationsInfo(page)).toContainText(
          invocationsDerivation(true).explain(true).how
        );
      }
    );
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
    SKILL_COMPONENT_NAME,
    COMMAND_COMPONENT_NAME,
    UNRELATED_COMPONENT_NAME,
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

function invocationsCardValue(page: Page): Locator {
  return invocationsCard(page).locator('[data-slot="card-title"]');
}

function invocationsCard(page: Page): Locator {
  return page
    .locator('[data-slot="card"]')
    .filter({
      has: page.getByRole("button", { exact: true, name: "About Invocations" }),
    })
    .locator("visible=true")
    .first();
}

async function openInvocationsInfo(page: Page): Promise<Locator> {
  await invocationsCard(page)
    .getByRole("button", { exact: true, name: "About Invocations" })
    .click();
  return page.getByRole("dialog", { exact: true, name: "About Invocations" });
}

async function withSeededDesktopProfile(
  { flagOn, prefix }: { flagOn: boolean; prefix: string },
  run: (page: Page) => Promise<void>
): Promise<void> {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));
  const seedGate = (dir: string) => {
    if (flagOn) {
      seedDesktopFeatureFlags(dir, {});
    }
  };

  try {
    const first = await launchDesktopApp({
      beforeLaunch: seedGate,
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
      beforeLaunch: seedGate,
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
