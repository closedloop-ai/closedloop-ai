import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  activeNavPanel,
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoNavSettled,
  launchDesktopApp,
} from "./helpers/desktop-app";
import type { SessionListSeed } from "./helpers/seed-branches-db";
import { seedCursorTranscript } from "./helpers/seed-cursor-transcript";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
  seededSessionsEnv,
  withSeededSessionsList,
} from "./helpers/seeded-sessions-list";

const FOREIGN_SESSION_TOKEN = "iss7697-foreign-cursor-session";
const FOREIGN_SESSION_STARTED_AT = "2026-06-26T15:00:00.000Z";
const ISOLATED_SESSION_TOKEN = "iss7697-isolated-cursor-session";

const SEEDED: SessionListSeed[] = [
  { sessionId: "iss7697-isolation-seeded", name: "iss7697-isolation-seeded" },
];

const SPEC_TIMEOUT_MS = 300_000;
const ROW_TIMEOUT_MS = 60_000;

test.describe("Seeded Sessions harness-home isolation (ISS-7697)", () => {
  test("a launch pointed at the operator's Cursor store lets that session into the population", async () => {
    test.setTimeout(SPEC_TIMEOUT_MS);

    const operator = makeOperatorCursorHome();
    const dirs = makeSeededSessionsDirs("iss7697-leaky");
    try {
      const { page, cleanup } = await launchDesktopApp({
        env: seededSessionsEnv(dirs, { CURSOR_HOME: operator.root }),
        keepUserDataDir: true,
        userDataDir: dirs.userDataDir,
      });
      try {
        const dashboard = await gotoNavSettled(page, "dashboard");
        await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);
        await expect(
          dashboard.getByText(FOREIGN_SESSION_TOKEN, { exact: true })
        ).toBeVisible({ timeout: ROW_TIMEOUT_MS });
        await showAllSessions(page);
        await expect(foreignSessionRow(page)).toBeVisible({
          timeout: ROW_TIMEOUT_MS,
        });
      } finally {
        await cleanup();
      }
    } finally {
      cleanupSeededSessionsDirs(dirs);
      operator.restore();
    }
  });

  test("the shared helper's environment keeps that same session out of the population", async () => {
    test.setTimeout(SPEC_TIMEOUT_MS);

    const operator = makeOperatorCursorHome();
    const dirs = makeSeededSessionsDirs("iss7697-isolated");
    try {
      const isolatedCursorHome = seededSessionsEnv(dirs).CURSOR_HOME;
      expect(
        isolatedCursorHome,
        "the shared helper's launch environment does not pin CURSOR_HOME, so this spec has no isolated home to plant its non-vacuity session in"
      ).toBeTruthy();
      seedCursorTranscript(isolatedCursorHome, {
        cwd: path.join(os.tmpdir(), ISOLATED_SESSION_TOKEN),
        sessionId: ISOLATED_SESSION_TOKEN,
        startedAt: FOREIGN_SESSION_STARTED_AT,
      });

      await withSeededSessionsList(dirs, SEEDED, async (page) => {
        const sessions = await gotoNavSettled(page, "sessions");
        await expect(
          sessions.getByRole("link", {
            name: ISOLATED_SESSION_TOKEN,
            exact: true,
          })
        ).toBeVisible({ timeout: ROW_TIMEOUT_MS });
        await expect(foreignSessionRow(page)).toHaveCount(0);
      });
    } finally {
      cleanupSeededSessionsDirs(dirs);
      operator.restore();
    }
  });

  test("every collector home the isolated set covers is redirected away from the operator's", () => {
    const dirs = makeSeededSessionsDirs("iss7697-env");
    try {
      const env = seededSessionsEnv(dirs);
      expect(Object.keys(env).sort()).toEqual([
        "CLAUDE_DESKTOP_SESSIONS_HOME",
        "CLAUDE_HOME",
        "CODEX_HOME",
        "COPILOT_HOME",
        "COPILOT_VSCODE_STORAGE_DIR",
        "CURSOR_HOME",
        "GROK_HOME",
        "OPENCODE_CONFIG_DIR",
        "OPENCODE_DATA_DIR",
      ]);
      for (const [key, value] of Object.entries(env)) {
        expect(value, `${key} escaped the run's temp roots`).toContain(
          os.tmpdir()
        );
      }
      expect(env.CLAUDE_HOME).toBe(dirs.claudeHome);
      expect(env.CODEX_HOME).toBe(dirs.codexHome);
    } finally {
      cleanupSeededSessionsDirs(dirs);
    }
  });
});

function foreignSessionRow(page: Page) {
  return activeNavPanel(page, "sessions").getByRole("link", {
    name: FOREIGN_SESSION_TOKEN,
    exact: true,
  });
}

async function showAllSessions(page: Page): Promise<void> {
  await gotoNavSettled(page, "sessions");
  await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);
}

function makeOperatorCursorHome(): { root: string; restore: () => void } {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "iss7697-operator-cursor-")
  );
  seedCursorTranscript(root, {
    sessionId: FOREIGN_SESSION_TOKEN,
    cwd: path.join(os.tmpdir(), FOREIGN_SESSION_TOKEN),
    startedAt: FOREIGN_SESSION_STARTED_AT,
  });

  const had = Object.hasOwn(process.env, "CURSOR_HOME");
  const previous = process.env.CURSOR_HOME;
  process.env.CURSOR_HOME = root;

  return {
    root,
    restore: () => {
      if (had) {
        process.env.CURSOR_HOME = previous;
      } else {
        Reflect.deleteProperty(process.env, "CURSOR_HOME");
      }
      fs.rmSync(root, { force: true, recursive: true });
    },
  };
}
