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
} from "./helpers/desktop-app";
import {
  type BodylessAgentComponentSeed,
  seedBodylessAgentComponent,
  waitForAgentComponentsSchema,
} from "./helpers/seed-agent-components-db";

const DEFINITION_EMPTY_STATE_FLAG_KEY = "agents-definition-empty-state-honesty";

const DESKTOP_VIEWPORT = { height: 900, width: 1380 };

const MOUNT_TIMEOUT_MS = 30_000;

const COMPONENT_KEY = "iss-5500-absent-definition";

function bodylessSeed(resolvedState: string): BodylessAgentComponentSeed {
  return {
    harness: "claude",
    id: "iss-5500-agent-component",
    key: COMPONENT_KEY,
    kind: AgentComponentKind.Subagent,
    name: "ISS-5500 Absent Definition",
    resolvedState,
    source: "acme/app",
  };
}

const COMPONENT_SLUG = encodeComponentSlug(
  AgentComponentKind.Subagent,
  COMPONENT_KEY
);

const DEFINITION_HEADING = "Definition";

const NEVER_RECORDED_TITLE = "No definition recorded";
const UNAVAILABLE_TITLE = "Definition unavailable";
const LEGACY_TITLE = "No definition captured";
const LEGACY_BODY = "We haven't captured this component's definition yet.";

test.describe("Agent detail definition absence reason, Labs gate ON (ISS-5500)", () => {
  test("says nothing was ever recorded for an unresolved identity", async () => {
    test.setTimeout(180_000);

    await withSeededDesktopProfile(
      {
        flagOn: true,
        prefix: "iss-5500-unresolved",
        resolvedState: "unresolved",
      },
      async (page) => {
        await page.setViewportSize(DESKTOP_VIEWPORT);

        await waitForLocalComponentDetail(page, COMPONENT_SLUG);
        await gotoHash(page, `/agents/${COMPONENT_SLUG}`);

        await expect(
          page.getByRole("heading", {
            exact: true,
            level: 2,
            name: DEFINITION_HEADING,
          })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expect(
          page.getByText(NEVER_RECORDED_TITLE, { exact: true })
        ).toBeVisible();

        await expect(
          page.getByText(UNAVAILABLE_TITLE, { exact: true })
        ).toHaveCount(0);
        await expect(page.getByText(LEGACY_BODY, { exact: true })).toHaveCount(
          0
        );
      }
    );
  });

  test("says the definition could not be loaded for an inaccessible identity", async () => {
    test.setTimeout(180_000);

    await withSeededDesktopProfile(
      {
        flagOn: true,
        prefix: "iss-5500-inaccessible",
        resolvedState: "inaccessible",
      },
      async (page) => {
        await page.setViewportSize(DESKTOP_VIEWPORT);

        await waitForLocalComponentDetail(page, COMPONENT_SLUG);
        await gotoHash(page, `/agents/${COMPONENT_SLUG}`);

        await expect(
          page.getByRole("heading", {
            exact: true,
            level: 2,
            name: DEFINITION_HEADING,
          })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expect(
          page.getByText(UNAVAILABLE_TITLE, { exact: true })
        ).toBeVisible();

        await expect(
          page.getByText(NEVER_RECORDED_TITLE, { exact: true })
        ).toHaveCount(0);
        await expect(page.getByText(LEGACY_BODY, { exact: true })).toHaveCount(
          0
        );
      }
    );
  });
});

test.describe("Agent detail definition absence reason, Labs gate OFF (ISS-5500 dark-launch no-op)", () => {
  test("keeps the single legacy line", async () => {
    test.setTimeout(180_000);

    await withSeededDesktopProfile(
      {
        flagOn: false,
        prefix: "iss-5500-flag-off",
        resolvedState: "unresolved",
      },
      async (page) => {
        await page.setViewportSize(DESKTOP_VIEWPORT);

        await waitForLocalComponentDetail(page, COMPONENT_SLUG);
        await gotoHash(page, `/agents/${COMPONENT_SLUG}`);

        await expect(
          page.getByRole("heading", {
            exact: true,
            level: 2,
            name: DEFINITION_HEADING,
          })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expect(
          page.getByText(LEGACY_TITLE, { exact: true })
        ).toBeVisible();
        await expect(
          page.getByText(LEGACY_BODY, { exact: true })
        ).toBeVisible();

        await expect(
          page.getByText(NEVER_RECORDED_TITLE, { exact: true })
        ).toHaveCount(0);
      }
    );
  });
});

async function withSeededDesktopProfile(
  {
    flagOn,
    prefix,
    resolvedState,
  }: { flagOn: boolean; prefix: string; resolvedState: string },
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
        [DEFINITION_EMPTY_STATE_FLAG_KEY]: true,
      });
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

    await seedBodylessAgentComponent(userDataDir, bodylessSeed(resolvedState));

    const { page, cleanup } = await launchDesktopApp({
      beforeLaunch: seedGate,
      env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
      keepUserDataDir: true,
      userDataDir,
    });
    try {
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

async function waitForLocalComponentDetail(
  page: Page,
  slug: string
): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async (target) => {
          const detailFn = (
            globalThis as unknown as {
              desktopApi?: {
                db?: {
                  getAgentComponentDetail?: (
                    slug: string
                  ) => Promise<unknown | null>;
                };
              };
            }
          ).desktopApi?.db?.getAgentComponentDetail;
          if (!detailFn) {
            return false;
          }
          try {
            return (await detailFn(target)) != null;
          } catch {
            return false;
          }
        }, slug),
      { timeout: MOUNT_TIMEOUT_MS }
    )
    .toBe(true);
}
