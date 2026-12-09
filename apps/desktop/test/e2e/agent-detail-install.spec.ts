import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  INSTALL_CANCEL_LABEL,
  INSTALL_LABEL,
  INSTALL_OVERWRITE_DESCRIPTION,
  INSTALL_OVERWRITE_TITLE,
  installNewFileTitle,
} from "../../src/renderer/components/agents/definition-install-copy";
import { gotoHash, launchDesktopApp } from "./helpers/desktop-app";
import { waitForAgentComponentsSchema } from "./helpers/seed-agent-components-db";
import { seedInstallableAgentComponent } from "./helpers/seed-installable-agent-component";

const COMPONENT_KEY = "install-e2e-reviewer";
const COMPONENT_SLUG = `subagent::${COMPONENT_KEY}`;
const REVISION_TEXT =
  "---\nname: install-e2e-reviewer\n---\nReview the change carefully.\n";
const DISK_TEXT =
  "---\nname: install-e2e-reviewer\n---\nAn older hand-edited body.\n";
const MOUNT_TIMEOUT_MS = 30_000;

test.describe("Install on the desktop Definition panel", () => {
  test("confirms with the definition text, then writes a new file", async () => {
    test.setTimeout(180_000);
    await withInstallProfile(
      { prefix: "install-new", current: REVISION_TEXT },
      async ({ page, target }) => {
        await openDetail(page);

        await page
          .getByRole("button", { exact: true, name: INSTALL_LABEL })
          .click();
        const dialog = page.getByRole("alertdialog");
        await expect(
          dialog.getByRole("heading", { name: installNewFileTitle(target) })
        ).toBeVisible();
        await expect(
          dialog.getByText("Review the change carefully.")
        ).toBeVisible();
        expect(fs.existsSync(target)).toBe(false);

        await dialog
          .getByRole("button", { exact: true, name: INSTALL_LABEL })
          .click();

        await expect
          .poll(() => readOrNull(target), { timeout: MOUNT_TIMEOUT_MS })
          .toBe(REVISION_TEXT);
      }
    );
  });

  test("shows the diff for a differing file; Cancel writes nothing, Install replaces it", async () => {
    test.setTimeout(180_000);
    await withInstallProfile(
      {
        prefix: "install-overwrite",
        current: DISK_TEXT,
        earlier: [REVISION_TEXT],
        onDisk: DISK_TEXT,
      },
      async ({ page, target }) => {
        await openDetail(page);
        await selectEarlierRevision(page);

        const install = page.getByRole("button", {
          exact: true,
          name: INSTALL_LABEL,
        });
        await install.click();
        const dialog = page.getByRole("alertdialog");
        await expect(
          dialog.getByRole("heading", { name: INSTALL_OVERWRITE_TITLE })
        ).toBeVisible();
        await expect(
          dialog.getByText(INSTALL_OVERWRITE_DESCRIPTION)
        ).toBeVisible();
        await expect(
          dialog
            .getByRole("row")
            .filter({ hasText: "An older hand-edited body." })
        ).toHaveCount(1);
        await expect(
          dialog
            .getByRole("row")
            .filter({ hasText: "Review the change carefully." })
        ).toHaveCount(1);

        await dialog
          .getByRole("button", { exact: true, name: INSTALL_CANCEL_LABEL })
          .click();
        await expect(dialog).toHaveCount(0);
        expect(readOrNull(target)).toBe(DISK_TEXT);

        await install.click();
        await page
          .getByRole("alertdialog")
          .getByRole("button", { exact: true, name: INSTALL_LABEL })
          .click();

        await expect
          .poll(() => readOrNull(target), { timeout: MOUNT_TIMEOUT_MS })
          .toBe(REVISION_TEXT);
      }
    );
  });
});

async function withInstallProfile(
  {
    prefix,
    current,
    earlier,
    onDisk,
  }: {
    prefix: string;
    current: string;
    earlier?: readonly string[];
    onDisk?: string;
  },
  run: (context: { page: Page; target: string }) => Promise<void>
): Promise<void> {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));
  const env = { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome };
  const target = path.join(claudeHome, "agents", `${COMPONENT_KEY}.md`);
  if (onDisk !== undefined) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, onDisk);
  }
  try {
    const first = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForAgentComponentsSchema(userDataDir);
    } finally {
      await first.cleanup();
    }
    await seedInstallableAgentComponent(userDataDir, {
      content: current,
      ...(earlier ? { earlier } : {}),
      harness: "claude",
      id: `${prefix}-component`,
      key: COMPONENT_KEY,
      kind: "subagent",
      name: "Install E2E Reviewer",
    });
    const { page, cleanup } = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForLocalComponentDetail(page);
      await run({ page, target });
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { force: true, recursive: true });
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
  }
}

async function selectEarlierRevision(page: Page): Promise<void> {
  await page.getByRole("combobox").click();
  await page
    .getByRole("listbox")
    .getByRole("option")
    .filter({ hasNotText: "Current" })
    .click();
  await expect(page.getByRole("textbox", { name: "Definition" })).toHaveValue(
    REVISION_TEXT
  );
  await expect(
    page.getByRole("button", { exact: true, name: INSTALL_LABEL })
  ).toBeEnabled({ timeout: MOUNT_TIMEOUT_MS });
}

async function openDetail(page: Page): Promise<void> {
  await gotoHash(page, `/agents/${COMPONENT_SLUG}`);
  await expect(page.getByRole("textbox", { name: "Definition" })).toBeVisible({
    timeout: MOUNT_TIMEOUT_MS,
  });
  await expect(
    page.getByRole("button", { exact: true, name: INSTALL_LABEL })
  ).toBeEnabled({ timeout: MOUNT_TIMEOUT_MS });
}

async function waitForLocalComponentDetail(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async (slug) => {
          const db = (
            globalThis as {
              desktopApi?: {
                db?: {
                  getAgentComponentDetail?: (s: string) => Promise<unknown>;
                };
              };
            }
          ).desktopApi?.db;
          try {
            return (await db?.getAgentComponentDetail?.(slug)) != null;
          } catch {
            return false;
          }
        }, COMPONENT_SLUG),
      { timeout: MOUNT_TIMEOUT_MS }
    )
    .toBe(true);
}

function readOrNull(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}
