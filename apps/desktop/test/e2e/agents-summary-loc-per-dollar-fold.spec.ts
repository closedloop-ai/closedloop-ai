import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar.ts";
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
import { waitForAgentComponentsSchema } from "./helpers/seed-agent-components-db";

const BOUNDED_PAGE_DATA_FLAG_KEY = "agents-bounded-page-data";

const AGENTS_SEARCH_LABEL = LIST_TOOLBAR_SEARCH_LABEL;
const DESKTOP_VIEWPORT = { height: 900, width: 1380 };
const MOUNT_TIMEOUT_MS = 30_000;

const SHARED_SESSION = "iss-6409-shared";
const ALPHA_SOLO_SESSION = "iss-6409-alpha-solo";
const BRAVO_SOLO_SESSION = "iss-6409-bravo-solo";
const ALPHA = "iss-6409-alpha";
const BRAVO = "iss-6409-bravo";
const NON_VERIFIABLE = "iss-6409-tool";
const NON_VERIFIABLE_KIND = "tool";
const NON_VERIFIABLE_SESSION = "iss-6409-tool-session";

function seededCorpus(): AgentComponentUsageCorpus {
  return {
    components: [
      {
        id: ALPHA,
        key: ALPHA,
        name: "ISS-6409 Alpha",
        usage: [
          { invocations: 2, sessionId: SHARED_SESSION },
          { invocations: 1, sessionId: ALPHA_SOLO_SESSION },
        ],
      },
      {
        id: BRAVO,
        key: BRAVO,
        name: "ISS-6409 Bravo",
        usage: [
          { invocations: 2, sessionId: SHARED_SESSION },
          { invocations: 1, sessionId: BRAVO_SOLO_SESSION },
        ],
      },
      {
        id: NON_VERIFIABLE,
        kind: NON_VERIFIABLE_KIND,
        key: NON_VERIFIABLE,
        name: "ISS-6409 Tool",
        usage: [{ invocations: 1, sessionId: NON_VERIFIABLE_SESSION }],
      },
    ],
    sessions: [
      {
        costUsd: 100,
        name: "ISS-6409 shared session",
        sessionId: SHARED_SESSION,
      },
      {
        costUsd: 100,
        name: "ISS-6409 alpha solo session",
        sessionId: ALPHA_SOLO_SESSION,
      },
      {
        costUsd: 50,
        name: "ISS-6409 bravo solo session",
        sessionId: BRAVO_SOLO_SESSION,
      },
      {
        costUsd: 10,
        name: "ISS-6409 tool session",
        sessionId: NON_VERIFIABLE_SESSION,
      },
    ],
  };
}

function locPerDollarCard(page: Page) {
  return page
    .getByRole("button", { name: `About ${LOC_PER_DOLLAR_LABEL}` })
    .locator("xpath=ancestor::*[@data-slot='card'][1]");
}

async function withSeededDesktop(
  run: (page: Page) => Promise<void>
): Promise<void> {
  const prefix = "iss-6409-fold";
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));
  const seedGate = (dir: string) => {
    seedDesktopFeatureFlags(dir, { [BOUNDED_PAGE_DATA_FLAG_KEY]: true });
  };

  try {
    const first = await launchDesktopApp({
      beforeLaunch: seedGate,
      env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForAgentComponentsSchema(userDataDir);
    } finally {
      await first.cleanup();
    }

    await seedAgentComponentUsage(userDataDir, seededCorpus());

    const { page, cleanup } = await launchDesktopApp({
      beforeLaunch: seedGate,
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

test.describe("Agents summary LOC/$ over the bounded read (ISS-6409)", () => {
  test("the card mounts over the bounded IPC read", async () => {
    test.setTimeout(180_000);
    await withSeededDesktop(async (page) => {
      await waitForLocalAgentComponentList(page);
      await gotoNav(page, "agents");
      await expect(page.getByLabel(AGENTS_SEARCH_LABEL)).toBeVisible({
        timeout: MOUNT_TIMEOUT_MS,
      });

      await expect(locPerDollarCard(page)).toBeVisible({
        timeout: MOUNT_TIMEOUT_MS,
      });
    });
  });
});
