import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { AgentComponentKind } from "@repo/api/src/types/agent-component.ts";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics.ts";
import { gotoHash, launchDesktopApp } from "./helpers/desktop-app";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";
import {
  type AgentComponentSeed,
  seedAgentComponent,
} from "./helpers/seed-agent-components-db";

const DESKTOP_VIEWPORT = { height: 900, width: 1380 };

const MOUNT_TIMEOUT_MS = 30_000;

const SEEDED_COMPONENT: AgentComponentSeed = {
  id: "iss-6642-agent-component",
  kind: AgentComponentKind.Command,
  key: "//cl-ci-babysit",
  name: "ISS-6642 Babysit Command",
  content: "ISS-6642 seeded definition body.",
  harness: "claude",
  source: "acme/app",
};

const CANONICAL_SLUG = encodeComponentSlug(
  SEEDED_COMPONENT.kind,
  SEEDED_COMPONENT.key
);

const ONCE_DECODED_SLUG = encodeURIComponent(CANONICAL_SLUG);

const DOUBLE_ENCODED_HASH = `/agents/${encodeURIComponent(ONCE_DECODED_SLUG)}`;

const NOT_FOUND_TITLE = "Component not found";

test.describe("Agent detail double-encoded slug repair (ISS-6642)", () => {
  test("a double-encoded agent hash renders the intended detail view and breadcrumb", async () => {
    test.setTimeout(180_000);

    await withSeededDesktopProfile(
      { prefix: "iss-6642-double-encoded" },
      async (page) => {
        await page.setViewportSize(DESKTOP_VIEWPORT);

        await expect
          .poll(() => localComponentResolves(page, CANONICAL_SLUG), {
            timeout: MOUNT_TIMEOUT_MS,
          })
          .toBe(true);
        expect(await localComponentResolves(page, ONCE_DECODED_SLUG)).toBe(
          false
        );

        await gotoHash(page, DOUBLE_ENCODED_HASH);

        await expect(
          page.getByRole("heading", {
            exact: true,
            name: SEEDED_COMPONENT.name,
          })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expect(
          page
            .locator("header")
            .getByText(SEEDED_COMPONENT.name, { exact: true })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expect(page.getByText(NOT_FOUND_TITLE)).toHaveCount(0);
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
    await initializeDesktopProfileSchema(userDataDir);

    await seedAgentComponent(userDataDir, SEEDED_COMPONENT);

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

async function localComponentResolves(
  page: Page,
  slug: string
): Promise<boolean> {
  return await page.evaluate(async (target) => {
    const detailFn = (
      globalThis as unknown as {
        desktopApi?: {
          db?: {
            getAgentComponentDetail?: (slug: string) => Promise<unknown | null>;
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
  }, slug);
}
