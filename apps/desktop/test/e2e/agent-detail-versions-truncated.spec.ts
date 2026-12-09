import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { AgentComponentKind } from "@repo/api/src/types/agent-component.ts";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics.ts";
import { gotoHash, launchDesktopApp } from "./helpers/desktop-app";
import { waitForAgentComponentsSchema } from "./helpers/seed-agent-components-db";
import {
  type InstallableAgentComponentSeed,
  seedInstallableAgentComponent,
} from "./helpers/seed-installable-agent-component";

const DESKTOP_VIEWPORT = { height: 900, width: 1380 };

const MOUNT_TIMEOUT_MS = 30_000;

const COMPONENT_KEY = "iss-5029-partial-history";

const SEEDED_COMPONENT: InstallableAgentComponentSeed = {
  id: "iss-5029-agent-component",
  kind: AgentComponentKind.Subagent,
  key: COMPONENT_KEY,
  name: "ISS-5029 Partial History",
  content: "ISS-5029 seeded definition body.",
  harness: "claude",
};

const COMPONENT_SLUG = encodeComponentSlug(
  SEEDED_COMPONENT.kind,
  SEEDED_COMPONENT.key
);

const DEFINITION_HEADING = "Definition";

const TRUNCATION_CAPTION_PATTERN = /revision history is partial/i;

test.describe("Agent detail partial-revision-history marker (ISS-5029)", () => {
  test("the desktop's own uncapped local history never describes itself as partial", async () => {
    test.setTimeout(180_000);

    await withSeededDesktopProfile(
      { prefix: "iss-5029-unconditional" },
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
          page.getByRole("textbox", { name: DEFINITION_HEADING })
        ).toHaveValue(SEEDED_COMPONENT.content);

        await expect(page.getByText(TRUNCATION_CAPTION_PATTERN)).toHaveCount(0);
      }
    );
  });
});

async function withSeededDesktopProfile(
  { prefix }: { prefix: string },
  run: (page: Page) => Promise<void>
): Promise<void> {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));
  try {
    const first = await launchDesktopApp({
      env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForAgentComponentsSchema(userDataDir);
    } finally {
      await first.cleanup();
    }

    await seedInstallableAgentComponent(userDataDir, SEEDED_COMPONENT);

    const { page, cleanup } = await launchDesktopApp({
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
