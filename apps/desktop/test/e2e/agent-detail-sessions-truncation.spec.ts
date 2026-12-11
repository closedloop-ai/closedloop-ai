import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { AgentComponentKind } from "@repo/api/src/types/agent-component.ts";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics.ts";
import { AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS } from "@repo/api/src/types/agent-component-invocation.ts";
import {
  gotoHash,
  launchDesktopApp,
  waitForLocalAgentComponentList,
} from "./helpers/desktop-app";
import {
  type AgentComponentUsageCorpus,
  seedAgentComponentUsage,
} from "./helpers/seed-agent-component-usage-db";
import { waitForAgentComponentsSchema } from "./helpers/seed-agent-components-db";

const DESKTOP_VIEWPORT = { height: 900, width: 1380 };
const MOUNT_TIMEOUT_MS = 30_000;

const COMPONENT_KEY = "iss-5464-desktop-complete";
const COMPONENT_NAME = "ISS-5464 Desktop Complete";
const COMPONENT_SLUG = encodeComponentSlug(
  AgentComponentKind.Subagent,
  COMPONENT_KEY
);

const SESSIONS_AT_THE_CLOUD_BOUND = 50;

const ANY_TRUNCATION_NOTICE = /Showing \d[\d,]* of [\d,]+\+? sessions/;
const RETIRED_NOTICE = /total unavailable/i;

const INVOCATIONS_ONE_PAST_THE_READ_BOUND =
  AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS + 1;

const RENDERED_INVOCATIONS = 50;

const EVIDENCE_NOTICE = `Showing ${RENDERED_INVOCATIONS} of ${INVOCATIONS_ONE_PAST_THE_READ_BOUND} invocations`;
const EVIDENCE_STATS_STRIP = `${INVOCATIONS_ONE_PAST_THE_READ_BOUND} recorded`;
const FLOOR_MARKED_EVIDENCE = /Showing [\d,]+ of [\d,]+\+ invocations/;
const EVIDENCE_UNAVAILABLE = "Evidence unavailable";

function sessionRowName(index: number): string {
  return `ISS-5464 desktop session ${index + 1}`;
}

function completeCorpus(sessionCount: number): AgentComponentUsageCorpus {
  const sessions = Array.from({ length: sessionCount }, (_unused, index) => ({
    sessionId: `iss-5464-desktop-session-${index}`,
    name: sessionRowName(index),
    linesAdded: 10,
    linesRemoved: 2,
    costUsd: 1,
  }));
  return {
    sessions,
    components: [
      {
        id: "iss-5464-desktop-component",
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

function heavyInvocationCorpus(invocations: number): AgentComponentUsageCorpus {
  const session = {
    sessionId: "iss-5520-desktop-session",
    name: sessionRowName(0),
    linesAdded: 10,
    linesRemoved: 2,
    costUsd: 1,
  };
  return {
    sessions: [session],
    components: [
      {
        id: "iss-5520-desktop-component",
        key: COMPONENT_KEY,
        name: COMPONENT_NAME,
        usage: [{ sessionId: session.sessionId, invocations }],
      },
    ],
  };
}

test.describe("Agent detail Evidence total, desktop adapter (ISS-5520)", () => {
  test("states the EXACT invocation total when the local row read was bounded", async () => {
    await withSeededDesktop(
      heavyInvocationCorpus(INVOCATIONS_ONE_PAST_THE_READ_BOUND),
      async (page) => {
        await test.step("navigate to the original component detail", () =>
          gotoHash(page, `#/agents/${COMPONENT_SLUG}`));

        await expect(page.getByText(sessionRowName(0)).first()).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });

        await page.getByRole("tab", { name: "Evidence" }).click();

        await expect(page.getByText(EVIDENCE_UNAVAILABLE)).toHaveCount(0);
        await expect(
          page.getByText(EVIDENCE_STATS_STRIP, { exact: true })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expect(page.getByText(EVIDENCE_NOTICE)).toBeVisible();
        await expect(page.getByText(FLOOR_MARKED_EVIDENCE)).toHaveCount(0);
      }
    );
  });
});

test.describe("Agent detail Sessions truncation, desktop adapter (ISS-5464)", () => {
  test("does not announce a truncation the local reader never made", async () => {
    await withSeededDesktop(
      completeCorpus(SESSIONS_AT_THE_CLOUD_BOUND),
      async (page) => {
        await test.step("navigate to the original component detail", () =>
          gotoHash(page, `#/agents/${COMPONENT_SLUG}`));

        await expect(page.getByText(sessionRowName(0)).first()).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });

        await expect(page.getByText(ANY_TRUNCATION_NOTICE)).toHaveCount(0);
        await expect(page.getByText(RETIRED_NOTICE)).toHaveCount(0);
      }
    );
  });

  test("stays silent for a small complete payload too", async () => {
    await withSeededDesktop(completeCorpus(4), async (page) => {
      await test.step("navigate to the original component detail", () =>
        gotoHash(page, `#/agents/${COMPONENT_SLUG}`));

      await expect(page.getByText(sessionRowName(0)).first()).toBeVisible({
        timeout: MOUNT_TIMEOUT_MS,
      });
      await expect(page.getByText(ANY_TRUNCATION_NOTICE)).toHaveCount(0);
    });
  });
});

async function withSeededDesktop(
  corpus: AgentComponentUsageCorpus,
  run: (page: Page) => Promise<void>
): Promise<void> {
  const prefix = "iss-5464-desktop";
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));

  try {
    const first =
      await test.step("launch the real schema or seeded subject", () =>
        launchDesktopApp({
          env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
          keepUserDataDir: true,
          userDataDir,
        }));
    try {
      await test.step("await original agent-component schema", () =>
        waitForAgentComponentsSchema(userDataDir));
    } finally {
      await first.cleanup();
    }

    await test.step("seed the original component corpus with app closed", () =>
      seedAgentComponentUsage(userDataDir, corpus));

    const { page, cleanup } =
      await test.step("launch the real schema or seeded subject", () =>
        launchDesktopApp({
          env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
          keepUserDataDir: true,
          userDataDir,
        }));
    try {
      await page.setViewportSize(DESKTOP_VIEWPORT);
      await test.step("await the real local component IPC before navigation", () =>
        waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS));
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
