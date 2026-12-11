import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { AgentComponentKind } from "@repo/api/src/types/agent-component.ts";
import {
  gotoHash,
  launchDesktopApp,
  waitForLocalAgentComponentList,
} from "./helpers/desktop-app";
import {
  type AgentComponentProvenanceSeed,
  seedAgentComponents,
} from "./helpers/seed-agent-components-db";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";

const DESKTOP_VIEWPORT = { height: 900, width: 1380 };

const MOUNT_TIMEOUT_MS = 30_000;

const RE_ALL_TAB = /^All$/;
const RE_COMMANDS_TAB = /^Commands$/;

const COMMAND_COMPONENT_NAME = "acme/iss-6641-ship-it";
const TOOL_COMPONENT_NAME = "acme/iss-6641-grep-runner";
const SKILL_COMPONENT_NAME = "acme/iss-6641-release-notes";

const SEEDED_COMPONENTS: AgentComponentProvenanceSeed[] = [
  {
    componentKind: AgentComponentKind.Command,
    externalId: COMMAND_COMPONENT_NAME,
    id: "iss-6641-command",
  },
  {
    componentKind: AgentComponentKind.Tool,
    externalId: TOOL_COMPONENT_NAME,
    id: "iss-6641-tool",
  },
  {
    componentKind: AgentComponentKind.Skill,
    externalId: SKILL_COMPONENT_NAME,
    id: "iss-6641-skill",
  },
];

const EMPTY_COPY = "No components yet.";

const UNSELECTABLE_KIND_PARAMS = [
  AgentComponentKind.Orchestration,
  "not-a-kind",
] as const;

test.describe("Agents ?kind= permalink at the desktop host (ISS-6641)", () => {
  test("resolves out of the hash, scopes the catalog, survives a reload, clears on All, and widens back to the remembered All for an unselectable kind", async () => {
    test.setTimeout(180_000);

    await withSeededDesktopProfile("iss-6641-permalink", async (page) => {
      await page.setViewportSize(DESKTOP_VIEWPORT);
      await waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS);

      await gotoHash(page, `/agents?kind=${AgentComponentKind.Command}`);

      await expect(
        page.getByRole("radio", { name: RE_COMMANDS_TAB })
      ).toHaveAttribute("aria-checked", "true", { timeout: MOUNT_TIMEOUT_MS });

      await expect(catalogRow(page, COMMAND_COMPONENT_NAME)).toHaveCount(1);
      await expect(catalogRow(page, TOOL_COMPONENT_NAME)).toHaveCount(0);
      await expect(catalogRow(page, SKILL_COMPONENT_NAME)).toHaveCount(0);

      await page.reload();
      await waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS);

      await expect(
        page.getByRole("radio", { name: RE_COMMANDS_TAB })
      ).toHaveAttribute("aria-checked", "true", { timeout: MOUNT_TIMEOUT_MS });
      await expect(catalogRow(page, COMMAND_COMPONENT_NAME)).toHaveCount(1);
      await expect(catalogRow(page, TOOL_COMPONENT_NAME)).toHaveCount(0);
      await expect(catalogRow(page, SKILL_COMPONENT_NAME)).toHaveCount(0);

      await page.getByRole("radio", { name: RE_ALL_TAB }).click();

      await expect(catalogRow(page, TOOL_COMPONENT_NAME)).toHaveCount(1);
      await expect(catalogRow(page, SKILL_COMPONENT_NAME)).toHaveCount(1);
      await expect(catalogRow(page, COMMAND_COMPONENT_NAME)).toHaveCount(1);

      await expect.poll(() => kindParamFromHash(page)).toBeNull();

      for (const kindParam of UNSELECTABLE_KIND_PARAMS) {
        await expectUnselectableKindWidensToRememberedAll(page, kindParam);
      }
    });
  });
});

async function kindParamFromHash(page: Page): Promise<string | null> {
  return await page.evaluate(() => {
    const raw = globalThis.location.hash;
    const hash = raw.startsWith("#") ? raw.slice(1) : raw;
    const queryStart = hash.indexOf("?");
    if (queryStart === -1) {
      return null;
    }
    return new URLSearchParams(hash.slice(queryStart + 1)).get("kind");
  });
}

function catalogRow(page: Page, componentName: string): Locator {
  return page.getByRole("row").filter({ hasText: componentName });
}

async function withSeededDesktopProfile(
  prefix: string,
  run: (page: Page) => Promise<void>
): Promise<void> {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));
  const env = { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome };

  try {
    const first = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForBranchesSchema(userDataDir);
    } finally {
      await first.cleanup();
    }

    await seedAgentComponents(userDataDir, SEEDED_COMPONENTS);

    const { page, cleanup } = await launchDesktopApp({
      env,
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

async function expectUnselectableKindWidensToRememberedAll(
  page: Page,
  kindParam: string
): Promise<void> {
  await gotoHash(page, `/agents?kind=${AgentComponentKind.Command}`);

  await expect(
    page.getByRole("radio", { name: RE_COMMANDS_TAB })
  ).toHaveAttribute("aria-checked", "true", { timeout: MOUNT_TIMEOUT_MS });
  await expect(catalogRow(page, COMMAND_COMPONENT_NAME)).toHaveCount(1);
  await expect(catalogRow(page, TOOL_COMPONENT_NAME)).toHaveCount(0);
  await expect(catalogRow(page, SKILL_COMPONENT_NAME)).toHaveCount(0);

  await gotoHash(page, `/agents?kind=${kindParam}`);

  await expect(page.getByRole("radio", { name: RE_ALL_TAB })).toHaveAttribute(
    "aria-checked",
    "true",
    { timeout: MOUNT_TIMEOUT_MS }
  );
  await expect(catalogRow(page, COMMAND_COMPONENT_NAME)).toHaveCount(1);
  await expect(catalogRow(page, TOOL_COMPONENT_NAME)).toHaveCount(1);
  await expect(catalogRow(page, SKILL_COMPONENT_NAME)).toHaveCount(1);
  await expect(page.getByText(EMPTY_COPY)).toHaveCount(0);
}
