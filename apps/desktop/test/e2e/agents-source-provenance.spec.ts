import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { AgentComponentKind } from "@repo/api/src/types/agent-component.ts";
import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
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

const SOURCE_PROVENANCE_FLAG_KEY = "agents-source-provenance-honesty";

const DESKTOP_VIEWPORT = { height: 900, width: 1380 };

const MOUNT_TIMEOUT_MS = 30_000;

const AGENTS_SEARCH_LABEL = LIST_TOOLBAR_SEARCH_LABEL;

const EM_DASH = "—";
const NO_SOURCE_RECORDED_TITLE = "No source recorded";

const PROVENANCE_COMPONENT_NAME = "iss-5009-repo-skill";
const PROVENANCE_SOURCE_URL = "https://github.com/acme/iss-5009-agents";

const ECHO_COMPONENT_NAME = "iss-5009-orphan-tool";

const SEEDED_SEARCH_NEEDLE = "iss-5009-";

const SEEDED_COMPONENTS: AgentComponentProvenanceSeed[] = [
  {
    componentKind: AgentComponentKind.Skill,
    externalId: PROVENANCE_COMPONENT_NAME,
    id: "iss-5009-with-provenance",
    sourceUrl: PROVENANCE_SOURCE_URL,
  },
  {
    componentKind: AgentComponentKind.Tool,
    externalId: ECHO_COMPONENT_NAME,
    id: "iss-5009-without-provenance",
  },
];

test.describe("Agents Source provenance honesty, Labs gate ON (ISS-5009)", () => {
  test("keeps real provenance and replaces the identity-key echo with an explained em dash", async () => {
    test.setTimeout(180_000);

    await withSeededDesktopProfile(
      { flagOn: true, prefix: "iss-5009-on" },
      async (page) => {
        await openSeededAgentsCatalog(page);

        const provenanceCell = sourceCell(page, PROVENANCE_COMPONENT_NAME);
        const echoCell = sourceCell(page, ECHO_COMPONENT_NAME);
        await expect(provenanceCell).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(echoCell).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expect(provenanceCell).toHaveText(PROVENANCE_SOURCE_URL);

        await expect(echoCell).toHaveText(EM_DASH);
        await expect(
          echoCell.getByText(ECHO_COMPONENT_NAME, { exact: true })
        ).toHaveCount(0);

        await expect(
          echoCell.getByTitle(NO_SOURCE_RECORDED_TITLE)
        ).toBeVisible();
      }
    );
  });
});

test.describe("Agents Source provenance honesty, Labs gate OFF (ISS-5009 dark-launch no-op)", () => {
  test("keeps today's identity-key echo in both Source cells", async () => {
    test.setTimeout(180_000);

    await withSeededDesktopProfile(
      { flagOn: false, prefix: "iss-5009-off" },
      async (page) => {
        await openSeededAgentsCatalog(page);

        const provenanceCell = sourceCell(page, PROVENANCE_COMPONENT_NAME);
        const echoCell = sourceCell(page, ECHO_COMPONENT_NAME);
        await expect(provenanceCell).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(echoCell).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expect(provenanceCell).toHaveText(PROVENANCE_COMPONENT_NAME);
        await expect(echoCell).toHaveText(ECHO_COMPONENT_NAME);

        await expect(
          page.getByText(PROVENANCE_SOURCE_URL, { exact: true })
        ).toHaveCount(0);
        await expect(page.getByTitle(NO_SOURCE_RECORDED_TITLE)).toHaveCount(0);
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

function sourceCell(page: Page, componentName: string) {
  return page
    .getByRole("row")
    .filter({ hasText: componentName })
    .locator('[role="gridcell"][data-column-id="source"]');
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
        [SOURCE_PROVENANCE_FLAG_KEY]: true,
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
