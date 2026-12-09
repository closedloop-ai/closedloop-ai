import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { AgentComponentKind } from "@repo/api/src/types/agent-component.ts";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics.ts";
import {
  gotoHash,
  launchDesktopApp,
  seedDesktopFeatureFlags,
  waitForLocalAgentComponentList,
} from "./helpers/desktop-app";
import {
  type AgentComponentUsageCorpus,
  seedAgentComponentUsage,
} from "./helpers/seed-agent-component-usage-db";
import { waitForAgentComponentsSchema } from "./helpers/seed-agent-components-db";

const DESKTOP_VIEWPORT = { height: 1000, width: 1380 };
const MOUNT_TIMEOUT_MS = 30_000;

const COMPONENT_KEY = "iss-5529-desktop-unmeasured-branches";
const COMPONENT_NAME = "ISS-5529 Desktop Unmeasured Branches";
const COMPONENT_SLUG = encodeComponentSlug(
  AgentComponentKind.Subagent,
  COMPONENT_KEY
);

const BRANCHES_UNAVAILABLE_TITLE = "Branches unavailable";
const BRANCHES_UNAVAILABLE_BODY =
  "This data source couldn't report the branches for this component.";
const NO_BRANCHES_TITLE = "No branches yet";
const BRANCH_DETAILS_UNAVAILABLE_TITLE = "Branch details unavailable";

function seededCorpus(): AgentComponentUsageCorpus {
  const sessions = Array.from({ length: 3 }, (_unused, index) => ({
    sessionId: `iss-5529-desktop-session-${index}`,
    name: `ISS-5529 desktop session ${index + 1}`,
    linesAdded: 180,
    linesRemoved: 20,
    costUsd: 3.25,
  }));
  return {
    sessions,
    components: [
      {
        id: "iss-5529-desktop-component",
        key: COMPONENT_KEY,
        name: COMPONENT_NAME,
        usage: sessions.map((session) => ({
          sessionId: session.sessionId,
          invocations: 4,
        })),
      },
    ],
  };
}

test.describe("Agent detail Branches tab, desktop gate ON (ISS-5529)", () => {
  test("does not deny branches the local reader never measured", async () => {
    test.setTimeout(180_000);

    await withSeededDesktop(
      { flagOn: true, prefix: "iss-5529-on" },
      async (page) => {
        await openBranchesTab(page);

        await expect(tabTrigger(page, "Branches")).toHaveAttribute(
          "aria-selected",
          "true"
        );

        await expect(panelText(page, BRANCHES_UNAVAILABLE_TITLE)).toHaveCount(
          1
        );
        await expect(panelText(page, BRANCHES_UNAVAILABLE_BODY)).toHaveCount(1);

        await expect(panelText(page, NO_BRANCHES_TITLE)).toHaveCount(0);
        await expect(
          panelText(page, BRANCH_DETAILS_UNAVAILABLE_TITLE)
        ).toHaveCount(0);
      }
    );
  });
});

async function openBranchesTab(page: Page): Promise<void> {
  await gotoHash(page, `/agents/${COMPONENT_SLUG}?tab=branches`);
  await expect(
    page.getByRole("heading", { exact: true, level: 1, name: COMPONENT_NAME })
  ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
}

function tabTrigger(page: Page, name: string): Locator {
  return page.getByRole("tab", { exact: true, name });
}

function panelText(page: Page, text: string): Locator {
  return page.getByRole("tabpanel").getByText(text, { exact: true });
}

async function withSeededDesktop(
  { flagOn, prefix }: { flagOn: boolean; prefix: string },
  run: (page: Page) => Promise<void>
): Promise<void> {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));
  const env = { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome };
  const seedGate = (dir: string) => {
    if (flagOn) {
      seedDesktopFeatureFlags(dir, {});
    }
  };

  try {
    const first = await launchDesktopApp({
      beforeLaunch: seedGate,
      env,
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
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await page.setViewportSize(DESKTOP_VIEWPORT);
      await waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS);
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
