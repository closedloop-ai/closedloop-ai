import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { AgentComponentKind } from "@repo/api/src/types/agent-component.ts";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics.ts";
import { AGENTS_VERSION_USAGE_FLAG_KEY } from "@repo/api/src/types/agents-version-usage-flag.ts";
import {
  gotoHash,
  launchDesktopApp,
  seedDesktopFeatureFlags,
  waitForLocalAgentComponentList,
} from "./helpers/desktop-app";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";
import {
  revisionContentHash,
  seedAgentComponentVersionUsage,
} from "./helpers/seed-agent-component-version-usage-db";

const DESKTOP_VIEWPORT = { height: 900, width: 1380 };
const MOUNT_TIMEOUT_MS = 30_000;

const COMPONENT_KIND = AgentComponentKind.Subagent;
const COMPONENT_KEY = "iss-10467-desktop-version-usage";
const COMPONENT_NAME = "ISS-10467 Desktop Version Usage";
const COMPONENT_SLUG = encodeComponentSlug(COMPONENT_KIND, COMPONENT_KEY);

const PANEL_HEADING = "Version usage";
const DEFINITION_HEADING = "Definition";
const SELECTOR_LABEL = "Content version to break usage down by";
const COMPARE_TOGGLE = "Compare the selected revision with another";
const CHANGE_COLUMN = "Change";
const INVOCATIONS_ROW = /Invocations/;
const INVOCATIONS_CHANGE = "14";

const OLDER_BODY = "ISS-10467 desktop older revision body.";
const CURRENT_BODY = "ISS-10467 desktop current revision body.";

const OLDER_CONTENT_HASH = revisionContentHash(OLDER_BODY);
const CURRENT_CONTENT_HASH = revisionContentHash(CURRENT_BODY);

const OLDER_INVOCATIONS = 9;
const CURRENT_INVOCATIONS = 23;

test.describe("Agent detail version usage, desktop gate ON (ISS-10467)", () => {
  test("reports the selected revision's own invocations from the local store", async () => {
    test.setTimeout(180_000);
    expect(OLDER_CONTENT_HASH.slice(0, 7)).not.toBe(
      CURRENT_CONTENT_HASH.slice(0, 7)
    );

    await withSeededDesktop(
      { flagOn: true, prefix: "iss-10467-on" },
      async (page) => {
        await openSeededComponentDetail(page);

        await expect(
          page.getByRole("heading", {
            exact: true,
            level: 2,
            name: PANEL_HEADING,
          })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expect(
          page.getByText(String(CURRENT_INVOCATIONS), { exact: true })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await page.getByRole("combobox", { name: SELECTOR_LABEL }).click();
        await page
          .getByRole("option", {
            name: new RegExp(OLDER_CONTENT_HASH.slice(0, 7)),
          })
          .click();

        await expect(
          page.getByText(String(OLDER_INVOCATIONS), { exact: true })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(
          page.getByText(String(CURRENT_INVOCATIONS), { exact: true })
        ).toHaveCount(0);
      }
    );
  });
});

test.describe("Agent detail version compare, desktop gate ON (ISS-10468)", () => {
  test("puts both revisions' local figures side by side with the change", async () => {
    test.setTimeout(180_000);

    await withSeededDesktop(
      { flagOn: true, prefix: "iss-10468-compare" },
      async (page) => {
        await openSeededComponentDetail(page);
        await expect(
          page.getByRole("heading", {
            exact: true,
            level: 2,
            name: PANEL_HEADING,
          })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await page.getByRole("button", { name: COMPARE_TOGGLE }).click();

        await expect(
          page.getByRole("columnheader", { name: CHANGE_COLUMN })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        const invocations = page.getByRole("row", { name: INVOCATIONS_ROW });
        await expect(
          invocations.getByText(String(CURRENT_INVOCATIONS), { exact: true })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(
          invocations.getByText(String(OLDER_INVOCATIONS), { exact: true })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(
          invocations.getByText(INVOCATIONS_CHANGE, { exact: true })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      }
    );
  });
});

test.describe("Agent detail version usage, desktop gate OFF (ISS-4779 dark launch)", () => {
  test("renders today's detail page with no drill-down affordance", async () => {
    test.setTimeout(180_000);

    await withSeededDesktop(
      { flagOn: false, prefix: "iss-10467-off" },
      async (page) => {
        await openSeededComponentDetail(page);

        await expect(
          page.getByRole("heading", {
            exact: true,
            level: 2,
            name: DEFINITION_HEADING,
          })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expect(
          page.getByRole("heading", {
            exact: true,
            level: 2,
            name: PANEL_HEADING,
          })
        ).toHaveCount(0);
        await expect(
          page.getByRole("combobox", { name: SELECTOR_LABEL })
        ).toHaveCount(0);
      }
    );
  });
});

async function openSeededComponentDetail(page: Page): Promise<void> {
  await gotoHash(page, `#/agents/${COMPONENT_SLUG}`);
  await expect(
    page.getByRole("heading", {
      exact: true,
      level: 2,
      name: DEFINITION_HEADING,
    })
  ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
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
      seedDesktopFeatureFlags(dir, {
        [AGENTS_VERSION_USAGE_FLAG_KEY]: true,
      });
    }
  };

  try {
    await initializeDesktopProfileSchema(userDataDir);

    await seedAgentComponentVersionUsage(userDataDir, {
      harness: "claude",
      id: "iss-10467-desktop-component",
      key: COMPONENT_KEY,
      kind: COMPONENT_KIND,
      name: COMPONENT_NAME,
      revisions: [
        {
          content: OLDER_BODY,
          usage: [
            { invocations: 4, sessionId: "iss-10467-desktop-session-0" },
            { invocations: 5, sessionId: "iss-10467-desktop-session-1" },
          ],
        },
        {
          content: CURRENT_BODY,
          usage: [
            { invocations: 20, sessionId: "iss-10467-desktop-session-2" },
            { invocations: 3, sessionId: "iss-10467-desktop-session-3" },
          ],
        },
      ],
    });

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
