import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { E2E_PARSE_QUARANTINE_ENV } from "../../src/main/collectors/engine/e2e-parse-quarantine-seam.js";
import {
  gotoNav,
  launchDesktopApp,
  seedDesktopFeatureFlags,
} from "./helpers/desktop-app";
import {
  seedClaudeTranscripts,
  seedPoisonClaudeTranscript,
} from "./helpers/seed";
import {
  STARTUP_BAR_ATTENTION_HEADLINE,
  startupBarSurface,
} from "./helpers/startup-bar-frames";

const HEALTHY_SESSION_ID = "quarantine-caveat-healthy-session";
const HEALTHY_SLUG = "quarantine-caveat-healthy";
const CAVEAT_PATTERN = /\d+ transcripts? couldn't be read/;
const IMPORTING_CAPTION = "Importing your history";
const SPEC_TIMEOUT_MS = 120_000;
/** The startup bar's stage treatment when it has source-file counts. */
const SOURCE_FILES_PROGRESS_NAME = "Agent history source files processed";
const SOURCE_FILE_COUNTER =
  /^\d{1,3}(?:,\d{3})* \/ \d{1,3}(?:,\d{3})* source files$/;

test.describe("Sessions quarantine caveat", () => {
  test("surfaces the 'transcripts couldn't be read' caveat through the real import boundary", async () => {
    test.setTimeout(SPEC_TIMEOUT_MS);
    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-quarantine-caveat-claude-")
    );
    seedClaudeTranscripts(claudeHome, [
      {
        sessionId: HEALTHY_SESSION_ID,
        slug: HEALTHY_SLUG,
        userText: "Healthy transcript for the quarantine-caveat E2E.",
        assistantText: "Imported normally alongside the poison transcript.",
      },
    ]);
    seedPoisonClaudeTranscript(claudeHome);

    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-quarantine-caveat-codex-")
    );

    const { page, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-quarantine-caveat-e2e-",
      beforeLaunch: (userDataDir) => {
        seedDesktopFeatureFlags(userDataDir, {
          collectCursorEnabled: false,
          collectCopilotEnabled: false,
        });
      },
      env: {
        CLAUDE_HOME: claudeHome,
        CODEX_HOME: codexHome,
        [E2E_PARSE_QUARANTINE_ENV]: "1",
      },
    });

    try {
      await gotoNav(page, "sessions");

      await expect(page.getByText(IMPORTING_CAPTION)).toHaveCount(0, {
        timeout: 30_000,
      });

      await expect(page.getByText(CAVEAT_PATTERN).first()).toBeVisible({
        timeout: 45_000,
      });

      // ISS-10463 (from ISS-5281): the same quarantine parks the startup bar on
      // its attention stage with a real ingest total, and its counter names the
      // unit it counts: source files, not sessions.
      const bar = page.getByRole("progressbar", {
        name: SOURCE_FILES_PROGRESS_NAME,
      });
      await expect(bar).toBeVisible({ timeout: 30_000 });
      const surface = startupBarSurface(bar);
      await expect(surface.getByRole("status").first()).toHaveText(
        STARTUP_BAR_ATTENTION_HEADLINE
      );
      await expect(surface.locator(".tabular-nums")).toHaveText(
        SOURCE_FILE_COUNTER
      );
    } finally {
      await cleanup();
      fs.rmSync(claudeHome, { recursive: true, force: true });
      fs.rmSync(codexHome, { recursive: true, force: true });
    }
  });
});
