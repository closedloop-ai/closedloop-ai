import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  DESKTOP_PARSING_SESSIONS_DESCRIPTION,
  DESKTOP_RECENT_SESSIONS_TITLE,
  DESKTOP_SYNCED_SESSIONS_TITLE,
  WEB_RECENT_SESSIONS_TITLE,
} from "@repo/app/insights/components/overview/recent-sessions-copy.ts";
import { DESKTOP_WELCOME_CTA_LABEL } from "@repo/app/onboarding/components/guided-onboarding-welcome-copy.ts";
import { z } from "zod";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";
import { seedClaudeTranscripts } from "./helpers/seed";

const WELCOME_HEADING = "Discover how you (and your team) build with AI.";
const SESSION_DISCOVERY_EYEBROW = "Session discovery";
const ROW_ANCHORS = "[data-tour]";
const ANALYZING_BAR =
  /^(Session analysis status|Desktop startup status|Agent history source files processed)$/;
const LOADING_SKELETON = '[data-testid="dashboard-loading"], .animate-pulse';
const STEP_BUDGET_MS = 30_000;
const SEEDED_SLUG_RE = /iss-10651-/;

const SEEDED_SESSIONS = Array.from({ length: 600 }, (_, index) => ({
  sessionId: `iss-10651-${index}`,
  slug: `iss-10651-${index}`,
}));

test("ISS-10651: the dashboard renders and keeps filling behind the onboarding modal", async () => {
  test.setTimeout(240_000);

  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-iss10651-claude-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-iss10651-codex-")
  );
  seedClaudeTranscripts(claudeHome, SEEDED_SESSIONS);

  const launched =
    await test.step("launch the real first-run collector subject", () =>
      launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepFirstRunState: true,
        userDataPrefix: "desktop-iss10651-",
      }));

  try {
    await test.step("navigate to the original dashboard", () =>
      gotoNav(launched.page, "dashboard"));

    await launched.page
      .getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
      .click({ timeout: STEP_BUDGET_MS });
    await expect(
      launched.page.getByText(SESSION_DISCOVERY_EYEBROW)
    ).toBeVisible({ timeout: STEP_BUDGET_MS });

    await expect(
      launched.page.getByRole("progressbar", {
        includeHidden: true,
        name: ANALYZING_BAR,
      })
    ).toHaveCount(0);
    const anchors = launched.page.locator(ROW_ANCHORS);
    let lastAnchorCount: number | null = null;
    await test.step("await real parsed dashboard rows behind onboarding", async () => {
      try {
        await expect
          .poll(
            async () => {
              lastAnchorCount = await anchors.count();
              return lastAnchorCount;
            },
            { timeout: STEP_BUDGET_MS }
          )
          .toBeGreaterThan(0);
      } catch (error) {
        await test
          .info()
          .attach("dashboard-last-row-count", {
            body: Buffer.from(JSON.stringify({ lastAnchorCount })),
            contentType: "application/json",
          })
          .catch(() => undefined);
        throw error;
      }
    });
    const drawnAnchors = await anchors.count();
    await expectImportStillParsing(launched.page);
    await expect(
      launched.page.getByRole("progressbar", {
        includeHidden: true,
        name: ANALYZING_BAR,
      })
    ).toHaveCount(0);
    const sessions = launched.page.locator('[data-tour="sessions"]');
    await expect(
      sessions.getByText(DESKTOP_RECENT_SESSIONS_TITLE, { exact: true })
    ).toBeVisible();
    const caption = sessions.getByText(DESKTOP_PARSING_SESSIONS_DESCRIPTION, {
      exact: true,
    });
    await expect(caption).toBeVisible();
    await expect(caption).not.toContainText("latest");
    await expect(
      sessions.getByText(DESKTOP_SYNCED_SESSIONS_TITLE, { exact: true })
    ).toHaveCount(0);
    await expect(
      sessions.getByText(WEB_RECENT_SESSIONS_TITLE, { exact: true })
    ).toHaveCount(0);
    await expect(launched.page.locator(LOADING_SKELETON)).toHaveCount(0);

    await expect
      .poll(() => launched.page.getByText(SEEDED_SLUG_RE).count(), {
        timeout: STEP_BUDGET_MS,
      })
      .toBeGreaterThan(0);
    await expect(launched.page.locator(LOADING_SKELETON)).toHaveCount(0);
    expect(await anchors.count()).toBeGreaterThanOrEqual(drawnAnchors);

    await expect(
      launched.page.getByText(SESSION_DISCOVERY_EYEBROW)
    ).toBeVisible();
    await expect(
      launched.page.getByRole("heading", { name: WELCOME_HEADING })
    ).toBeHidden();
    await launched.page
      .getByRole("button", { name: "Continue", exact: true })
      .click();
    await expect(
      launched.page.getByText(SESSION_DISCOVERY_EYEBROW)
    ).toBeHidden();
    await expect(
      launched.page.getByRole("progressbar", {
        includeHidden: true,
        name: ANALYZING_BAR,
      })
    ).toBeVisible();
    await expect(
      launched.page.getByRole("button", {
        includeHidden: true,
        name: PAUSE_OR_RESUME,
      })
    ).toHaveCount(0);
    await launched.page.screenshot({
      path: test.info().outputPath("continued-ambient-bar.png"),
    });
  } finally {
    await launched.cleanup();
    fs.rmSync(claudeHome, { recursive: true, force: true });
    fs.rmSync(codexHome, { recursive: true, force: true });
  }
});

const ingestStatusSchema = z.object({
  ingest: z.object({
    complete: z.boolean(),
    processed: z.number().int().nonnegative(),
    total: z.number().int().positive(),
  }),
});

async function expectImportStillParsing(page: Page): Promise<void> {
  const { ingest } = ingestStatusSchema.parse(
    await page.evaluate(() => {
      const { desktopApi } = window as typeof window & {
        desktopApi: { getRuntimeStatus: () => Promise<unknown> };
      };
      return desktopApi.getRuntimeStatus();
    })
  );
  expect(ingest.complete).toBe(false);
  expect(ingest.processed).toBeGreaterThan(0);
  expect(ingest.processed).toBeLessThan(ingest.total);
}

const PAUSE_OR_RESUME = /pause|resume.*processing/i;
