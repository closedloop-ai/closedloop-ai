import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import { MIN_WINDOW_WIDTH } from "../../src/shared/window-defaults.js";
import {
  gotoNav,
  launchDesktopApp,
  seedDesktopFeatureFlags,
  waitForLocalAgentComponentList,
} from "./helpers/desktop-app";
import {
  type AgentComponentProvenanceSeed,
  seedAgentComponents,
} from "./helpers/seed-agent-components-db";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";

const CARD_ATTRIBUTE_LABELS_FLAG_KEY = "agents-card-attribute-labels";

const NARROW_VIEWPORT = { height: 900, width: MIN_WINDOW_WIDTH };

const MOUNT_TIMEOUT_MS = 30_000;

const AGENTS_SEARCH_LABEL = LIST_TOOLBAR_SEARCH_LABEL;

const TOOL_COMPONENT_NAME = "iss-5532-refactor-tool";

const TYPE_COLUMN_LABEL = "Type";
const TOOL_KIND_TEXT = "Tool";

const SEEDED_COMPONENTS: AgentComponentProvenanceSeed[] = [
  {
    componentKind: "tool",
    externalId: TOOL_COMPONENT_NAME,
    id: "iss-5532-card-attribute-labels",
  },
];

test.describe("Agents card attribute labels, Labs gate ON (ISS-5532)", () => {
  test("names the type the narrow card promotes into its header", async () => {
    test.setTimeout(180_000);

    await withSeededDesktopProfile(
      { flagOn: true, prefix: "iss-5532-on" },
      async (page) => {
        await openSeededAgentsCatalog(page, NARROW_VIEWPORT);

        await expect(cardFor(page, TOOL_COMPONENT_NAME)).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });

        await expect(headerValueFor(page, TYPE_COLUMN_LABEL)).toHaveText(
          TOOL_KIND_TEXT
        );
      }
    );
  });
});

async function openSeededAgentsCatalog(
  page: Page,
  viewport: { height: number; width: number }
): Promise<void> {
  await page.setViewportSize(viewport);
  await waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS);
  await gotoNav(page, "agents");
  const search = page.getByLabel(AGENTS_SEARCH_LABEL);
  await expect(search).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
  await search.fill(TOOL_COMPONENT_NAME);
}

function cardFor(page: Page, name: string): Locator {
  return page.locator('[data-slot="card"]').filter({ hasText: name });
}

function cardHeaderList(page: Page): Locator {
  return page.locator('[data-slot="card-header"] dl');
}

function headerValueFor(page: Page, term: string): Locator {
  return cardHeaderList(page)
    .locator("div")
    .filter({ has: page.getByRole("term").filter({ hasText: term }) })
    .getByRole("definition");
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
      seedDesktopFeatureFlags(dir, {
        [CARD_ATTRIBUTE_LABELS_FLAG_KEY]: true,
      });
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

    await seedAgentComponents(userDataDir, SEEDED_COMPONENTS);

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
