import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  AGENT_COMPONENT_INVENTORY_CAP,
  AgentComponentKind,
  Harness,
} from "@repo/api/src/types/agent-component.ts";
import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import {
  gotoNavSettled,
  launchDesktopApp,
  waitForLocalAgentComponentList,
} from "./helpers/desktop-app";
import {
  type AgentComponentProvenanceSeed,
  seedAgentComponents,
  waitForAgentComponentsSchema,
} from "./helpers/seed-agent-components-db";

const WIDE_VIEWPORT = { height: 900, width: 1380 };

const MOUNT_TIMEOUT_MS = 60_000;
const AGENTS_NAV_ID = "agents";
const AGENTS_SEARCH_LABEL = LIST_TOOLBAR_SEARCH_LABEL;
const COMPONENTS_CARD_LABEL = "Components";
const CARD_SELECTOR = '[data-slot="card"]';
const CARD_VALUE_SELECTOR = '[data-slot="card-title"]';

const POPULATION_SIZE = AGENT_COMPONENT_INVENTORY_CAP + 11;

const SEED_CHUNK_SIZE = 500;

const MARKER_NAME = "zz-iss-8933-late-page-marker";
const SOURCE_URL = "https://github.com/acme/iss-8933-pack";

const POPULATION_TEXT = POPULATION_SIZE.toLocaleString("en-US");

test.describe("Agents inventory, later-page component (ISS-8933)", () => {
  test("counts a later-page component in the inventory total", async () => {
    test.setTimeout(600_000);

    await withSeededDesktopProfile("iss-8933-total", async (page) => {
      const panel = await openSeededAgentsCatalog(page);

      await expect(componentsCardValue(panel)).toHaveText(POPULATION_TEXT, {
        timeout: MOUNT_TIMEOUT_MS,
      });

      await expect(catalogRow(panel, MARKER_NAME)).toHaveCount(0);
    });
  });

  test("finds a later-page component in the rendered inventory", async () => {
    test.setTimeout(600_000);

    await withSeededDesktopProfile("iss-8933-marker", async (page) => {
      const panel = await openSeededAgentsCatalog(page);

      await expect(componentsCardValue(panel)).toHaveText(POPULATION_TEXT, {
        timeout: MOUNT_TIMEOUT_MS,
      });

      const search = panel.getByLabel(AGENTS_SEARCH_LABEL);
      await expect(search).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      await search.fill(MARKER_NAME);

      await expect(catalogRow(panel, MARKER_NAME)).toHaveCount(1, {
        timeout: MOUNT_TIMEOUT_MS,
      });
      await expect(componentsCardValue(panel)).toHaveText("1");
    });
  });
});

async function openSeededAgentsCatalog(page: Page): Promise<Locator> {
  await page.setViewportSize(WIDE_VIEWPORT);
  await waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS);
  return await gotoNavSettled(page, AGENTS_NAV_ID, MOUNT_TIMEOUT_MS);
}

function componentsCardValue(panel: Locator): Locator {
  return panel
    .locator(CARD_SELECTOR)
    .filter({ hasText: COMPONENTS_CARD_LABEL })
    .first()
    .locator(CARD_VALUE_SELECTOR);
}

function catalogRow(panel: Locator, componentName: string): Locator {
  return panel.getByRole("row").filter({ hasText: componentName });
}

function seededComponents(): AgentComponentProvenanceSeed[] {
  const fillers = Array.from(
    { length: POPULATION_SIZE - 1 },
    (_unused, index) =>
      seedRow(
        `iss-8933-filler-${String(index).padStart(5, "0")}`,
        AgentComponentKind.Skill
      )
  );
  return [...fillers, seedRow(MARKER_NAME, AgentComponentKind.Subagent)];
}

function seedRow(name: string, kind: string): AgentComponentProvenanceSeed {
  return {
    componentKind: kind,
    externalId: name,
    harness: Harness.Claude,
    id: name,
    sourceUrl: SOURCE_URL,
  };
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
  const env = { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome };

  try {
    const first = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForAgentComponentsSchema(userDataDir);
    } finally {
      await first.cleanup();
    }

    const components = seededComponents();
    for (let at = 0; at < components.length; at += SEED_CHUNK_SIZE) {
      await seedAgentComponents(
        userDataDir,
        components.slice(at, at + SEED_CHUNK_SIZE)
      );
    }

    const { page, cleanup } = await launchDesktopApp({
      env,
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
