import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { isolatedHarnessHomes } from "../helpers/isolated-harness-homes";
import {
  breadcrumbParentLink,
  gotoHash,
  launchDesktopApp,
} from "./helpers/desktop-app";
import {
  seedClaudeSubagentTranscripts,
  seedClaudeTranscripts,
} from "./helpers/seed";
import { seedSessionSubagents } from "./helpers/seed-session-subagents";

const SESSION_ID = "transcript-caption-e2e";
const PROJECT = "e2e-transcript-caption";
const SUBAGENT_IDS = [
  "agent-caption-alpha",
  "agent-caption-bravo",
  "agent-caption-charlie",
  "agent-caption-delta",
] as const;

const UNTRANSCRIBED_SUBAGENTS = [
  { name: "Untranscribed one", startedAt: "2026-06-26T16:01:00.000Z" },
  { name: "Untranscribed two", startedAt: "2026-06-26T16:02:00.000Z" },
  { name: "Untranscribed three", startedAt: "2026-06-26T16:03:00.000Z" },
] as const;

const DISCLOSURE_NAME = /subagent transcripts/i;
const RECONCILED_NAME = /Subagent transcripts \(4\)/;
const MISMATCH_CLAUSE = /7 subagents, 4 transcripts available/;
const ANY_PARENTHETICAL = /Subagent transcripts \(\d+\)/;
const ANY_COUNT_CLAUSE = /transcripts? available/;
const TRANSPORT_WORDING = /archived|synced|uploaded/i;
const LAUNCH_TIMEOUT_MS = 60_000;
const IMPORT_TIMEOUT_MS = 120_000;

test.describe("Session detail subagent transcript caption", () => {
  test("prints its own count and no reconciliation clause when the numbers agree", async () => {
    test.setTimeout(180_000);

    await withCaptionSession({ untranscribed: [] }, async (page) => {
      const trigger = page.getByRole("button", { name: DISCLOSURE_NAME });
      await expect(trigger).toBeVisible({ timeout: LAUNCH_TIMEOUT_MS });

      await expect(trigger).toHaveAccessibleName(RECONCILED_NAME);
      await expect(trigger).not.toHaveAccessibleName(ANY_COUNT_CLAUSE);
      await expect(trigger).not.toHaveAccessibleName(TRANSPORT_WORDING);
    });
  });

  test("reconciles the reported subagent count against the readable transcripts", async () => {
    test.setTimeout(180_000);

    await withCaptionSession(
      { untranscribed: UNTRANSCRIBED_SUBAGENTS },
      async (page) => {
        const trigger = page.getByRole("button", { name: DISCLOSURE_NAME });
        await expect(trigger).toBeVisible({ timeout: LAUNCH_TIMEOUT_MS });

        await expect(trigger).toHaveAccessibleName(MISMATCH_CLAUSE);
        await expect(trigger).not.toHaveAccessibleName(ANY_PARENTHETICAL);
        await expect(trigger).not.toHaveAccessibleName(TRANSPORT_WORDING);
      }
    );
  });
});

async function expectSwitcherMounted(
  page: Page,
  timeout: number
): Promise<void> {
  await expect(breadcrumbParentLink(page, "Sessions")).toBeVisible({ timeout });
  await expect(page.getByRole("link", { name: "Main" })).toBeVisible({
    timeout,
  });
}

async function withCaptionSession(
  options: {
    untranscribed: readonly { name: string; startedAt: string }[];
  },
  body: (page: Page) => Promise<void>
): Promise<void> {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-tcaption-claude-")
  );
  const harnessHomesRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-tcaption-homes-")
  );
  const harnessEnv = {
    ...isolatedHarnessHomes(harnessHomesRoot),
    CLAUDE_HOME: claudeHome,
  };
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-tcaption-udd-")
  );

  try {
    seedClaudeTranscripts(
      claudeHome,
      [{ sessionId: SESSION_ID, slug: SESSION_ID }],
      PROJECT
    );
    seedClaudeSubagentTranscripts(
      claudeHome,
      SESSION_ID,
      SUBAGENT_IDS,
      PROJECT
    );

    if (options.untranscribed.length > 0) {
      const importLaunch = await launchDesktopApp({
        env: harnessEnv,
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await gotoHash(importLaunch.page, `/sessions/${SESSION_ID}`);
        await expectSwitcherMounted(importLaunch.page, IMPORT_TIMEOUT_MS);
        expect(importLaunch.pageErrors).toEqual([]);
      } finally {
        await importLaunch.cleanup();
      }

      await seedSessionSubagents(
        userDataDir,
        SESSION_ID,
        options.untranscribed.map((subagent) => ({
          name: subagent.name,
          startedAt: subagent.startedAt,
          subagentType: "general-purpose",
        }))
      );
    }

    const { page, pageErrors, cleanup } = await launchDesktopApp({
      env: harnessEnv,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await gotoHash(page, `/sessions/${SESSION_ID}`);
      await expectSwitcherMounted(page, IMPORT_TIMEOUT_MS);
      await body(page);
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(harnessHomesRoot, { force: true, recursive: true });
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
}
