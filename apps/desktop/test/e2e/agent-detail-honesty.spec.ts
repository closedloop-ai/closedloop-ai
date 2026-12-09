import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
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

const DESKTOP_VIEWPORT = { height: 900, width: 1380 };
const MOUNT_TIMEOUT_MS = 30_000;

const COMPONENT_KEY = "iss-5519-desktop-honest";
const COMPONENT_NAME = "ISS-5519 Desktop Honest";
const COMPONENT_SLUG = encodeComponentSlug(
  AgentComponentKind.Subagent,
  COMPONENT_KEY
);

const LINES_SHIPPED_LABEL = "Lines shipped";
const TOTAL_COST_LABEL = "Total cost";
const LOC_PER_DOLLAR_LABEL = "LOC / $";
const _EM_DASH = "—";

function sessionRowName(index: number): string {
  return `ISS-5519 desktop session ${index + 1}`;
}

function seededCorpus(): AgentComponentUsageCorpus {
  const sessions = Array.from({ length: 4 }, (_unused, index) => ({
    sessionId: `iss-5519-desktop-session-${index}`,
    name: sessionRowName(index),
    linesAdded: 240,
    linesRemoved: 30,
    costUsd: 4.5,
  }));
  return {
    sessions,
    components: [
      {
        id: "iss-5519-desktop-component",
        key: COMPONENT_KEY,
        name: COMPONENT_NAME,
        usage: sessions.map((session) => ({
          sessionId: session.sessionId,
          invocations: 3,
        })),
      },
    ],
  };
}

test.describe("Agent detail honesty, desktop Labs gate ON (ISS-5519)", () => {
  test("drops the two cards the local detail can never measure", async () => {
    test.setTimeout(180_000);

    await withSeededDesktop(
      { flagOn: true, prefix: "iss-5519-on" },
      async (page) => {
        await openSeededComponentDetail(page);

        await expect(
          page.getByText(LOC_PER_DOLLAR_LABEL, { exact: true })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expect(
          page.getByText(LINES_SHIPPED_LABEL, { exact: true })
        ).toHaveCount(0);
        await expect(
          page.getByText(TOTAL_COST_LABEL, { exact: true })
        ).toHaveCount(0);
      }
    );
  });
});

async function openSeededComponentDetail(page: Page): Promise<void> {
  await gotoHash(page, `#/agents/${COMPONENT_SLUG}`);
  await expect(page.getByText(sessionRowName(0)).first()).toBeVisible({
    timeout: MOUNT_TIMEOUT_MS,
  });
}

function _metricCard(page: Page, label: string) {
  return page
    .locator('[data-slot="card"]')
    .filter({ has: page.getByText(label, { exact: true }) });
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
