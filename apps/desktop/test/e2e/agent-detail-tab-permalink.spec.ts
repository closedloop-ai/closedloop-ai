import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type ElectronApplication,
  expect,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import { AgentComponentKind } from "@repo/api/src/types/agent-component.ts";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics.ts";
import {
  gotoHash,
  launchDesktopApp,
  waitForLocalAgentComponentList,
} from "./helpers/desktop-app";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";
import {
  type AgentComponentUsageCorpus,
  seedAgentComponentUsage,
} from "./helpers/seed-agent-component-usage-db";

const DESKTOP_VIEWPORT = { height: 1000, width: 1380 };
const MOUNT_TIMEOUT_MS = 30_000;

const COMPONENT_KEY = "iss-6647-desktop-tab-permalink";
const COMPONENT_NAME = "ISS-6647 Desktop Tab Permalink";
const COMPONENT_SLUG = encodeComponentSlug(
  AgentComponentKind.Subagent,
  COMPONENT_KEY
);

const SESSION_ROW_NAME = "ISS-6647 desktop sessions-panel row";
const SESSION_ID = "iss-6647-desktop-session";

const SEEDED_INVOCATIONS = 3;
const EVIDENCE_STATS_STRIP = `${SEEDED_INVOCATIONS} recorded`;

const UNSELECTABLE_TAB_PARAMS = ["nonsense", "properties", ""] as const;

const PRE_RELOAD_MARKER = "__iss6647PreReload";

const SEEDED_CORPUS: AgentComponentUsageCorpus = {
  components: [
    {
      id: "iss-6647-desktop-component",
      key: COMPONENT_KEY,
      name: COMPONENT_NAME,
      usage: [{ invocations: SEEDED_INVOCATIONS, sessionId: SESSION_ID }],
    },
  ],
  sessions: [
    {
      costUsd: 1,
      name: SESSION_ROW_NAME,
      sessionId: SESSION_ID,
    },
  ],
};

test.describe("Agent detail ?tab= permalink at the desktop host (ISS-6647)", () => {
  test("resolves out of the hash, renders that PANEL, is WRITTEN back to the hash on a tab click, survives a reload, and falls back for an unknown value", async () => {
    test.setTimeout(240_000);

    await withSeededDesktop(async (app, page) => {
      await page.setViewportSize(DESKTOP_VIEWPORT);
      await waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS);

      await gotoDetail(page, "evidence");

      await expect(tabTrigger(page, "Evidence")).toHaveAttribute(
        "aria-selected",
        "true",
        { timeout: MOUNT_TIMEOUT_MS }
      );

      await expect(panelText(page, EVIDENCE_STATS_STRIP)).toHaveCount(1);
      await expect(panelText(page, SESSION_ROW_NAME)).toHaveCount(0);

      await reloadProvingNewDocument(app, page);
      await waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS);
      await expectDetailResolved(page);

      await expect(tabTrigger(page, "Evidence")).toHaveAttribute(
        "aria-selected",
        "true",
        { timeout: MOUNT_TIMEOUT_MS }
      );
      await expect(panelText(page, EVIDENCE_STATS_STRIP)).toHaveCount(1);
      await expect(panelText(page, SESSION_ROW_NAME)).toHaveCount(0);

      await gotoDetail(page, "sessions");
      await expect(panelText(page, SESSION_ROW_NAME)).toHaveCount(1);
      await expect(panelText(page, EVIDENCE_STATS_STRIP)).toHaveCount(0);

      await tabTrigger(page, "Evidence").click();

      await expect(panelText(page, EVIDENCE_STATS_STRIP)).toHaveCount(1);
      await expect(panelText(page, SESSION_ROW_NAME)).toHaveCount(0);
      await expect.poll(() => paramFromHash(page, "view")).toBe("evidence");
      expect(await paramFromHash(page, "tab")).toBe("sessions");

      await reloadProvingNewDocument(app, page);
      await waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS);
      await expectDetailResolved(page);
      await expect(panelText(page, EVIDENCE_STATS_STRIP)).toHaveCount(1);
      await expect(panelText(page, SESSION_ROW_NAME)).toHaveCount(0);

      await tabTrigger(page, "Sessions").click();

      await expect(panelText(page, SESSION_ROW_NAME)).toHaveCount(1);
      await expect(panelText(page, EVIDENCE_STATS_STRIP)).toHaveCount(0);

      await expect.poll(() => paramFromHash(page, "view")).toBeNull();

      for (const tabParam of UNSELECTABLE_TAB_PARAMS) {
        await gotoDetail(page, "evidence");
        await expect(panelText(page, EVIDENCE_STATS_STRIP)).toHaveCount(1);

        await gotoDetail(page, tabParam);

        await expect(tabTrigger(page, "Sessions")).toHaveAttribute(
          "aria-selected",
          "true",
          { timeout: MOUNT_TIMEOUT_MS }
        );
        await expect(panelText(page, SESSION_ROW_NAME)).toHaveCount(1);
        await expect(panelText(page, EVIDENCE_STATS_STRIP)).toHaveCount(0);
      }
    });
  });
});

async function gotoDetail(page: Page, tabParam: string): Promise<void> {
  await gotoHash(
    page,
    `/agents/${COMPONENT_SLUG}?tab=${encodeURIComponent(tabParam)}`
  );
  await expectDetailResolved(page);
}

async function expectDetailResolved(page: Page): Promise<void> {
  await expect(
    page.getByRole("heading", { exact: true, level: 1, name: COMPONENT_NAME })
  ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
}

async function reloadProvingNewDocument(
  app: ElectronApplication,
  page: Page
): Promise<void> {
  await page.evaluate((marker) => {
    (globalThis as unknown as Record<string, boolean>)[marker] = true;
  }, PRE_RELOAD_MARKER);

  await Promise.all([
    page.waitForEvent("framenavigated"),
    app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.reload();
    }),
  ]);
  await page.waitForLoadState("domcontentloaded");

  await expect
    .poll(() =>
      page.evaluate(
        (marker) =>
          (globalThis as unknown as Record<string, boolean>)[marker] === true,
        PRE_RELOAD_MARKER
      )
    )
    .toBe(false);
}

async function paramFromHash(page: Page, name: string): Promise<string | null> {
  return await page.evaluate((param) => {
    const raw = globalThis.location.hash;
    const hash = raw.startsWith("#") ? raw.slice(1) : raw;
    const queryStart = hash.indexOf("?");
    if (queryStart === -1) {
      return null;
    }
    return new URLSearchParams(hash.slice(queryStart + 1)).get(param);
  }, name);
}

function tabTrigger(page: Page, name: string): Locator {
  return page
    .getByRole("tablist", { exact: true, name: "Invocations" })
    .getByRole("tab", { exact: true, name });
}

function panelText(page: Page, text: string): Locator {
  return page.getByRole("tabpanel").getByText(text, { exact: true });
}

async function withSeededDesktop(
  run: (app: ElectronApplication, page: Page) => Promise<void>
): Promise<void> {
  const prefix = "iss-6647-desktop";
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));
  const env = { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome };

  try {
    await initializeDesktopProfileSchema(userDataDir);

    await seedAgentComponentUsage(userDataDir, SEEDED_CORPUS);

    const { app, page, cleanup } = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await run(app, page);
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { force: true, recursive: true });
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
  }
}
