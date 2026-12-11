import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";
import {
  type SessionListSeed,
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SEEDED: SessionListSeed[] = [
  { sessionId: "fea-2939-insights-alpha", name: "fea-2939 insights alpha" },
  { sessionId: "fea-2939-insights-bravo", name: "fea-2939 insights bravo" },
];

const POPULATED_COUNT_FOOTER = "1-2 of 2";

test.describe("Insights load-and-verify (FEA-2939)", () => {
  test("Load insights click populates the bounded session table", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-insights-load-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-insights-load-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-insights-load-udd-")
    );

    try {
      const first = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await waitForBranchesSchema(userDataDir);
      } finally {
        await first.cleanup();
      }

      await seedSessionsList(userDataDir, SEEDED);

      const { page, pageErrors, cleanup } = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });

      try {
        await gotoNav(page, "insights");

        await expect(
          page.getByRole("heading", {
            exact: true,
            level: 1,
            name: "Insights",
          })
        ).toBeVisible({ timeout: 30_000 });
        const loadButton = page.getByRole("button", { name: "Load insights" });
        await expect(loadButton).toBeVisible({ timeout: 15_000 });

        await loadButton.click();

        await expect(
          page.getByText(POPULATED_COUNT_FOOTER, { exact: true })
        ).toBeVisible({
          timeout: 30_000,
        });
        await expect(page.getByText("No synced sessions found.")).toHaveCount(
          0
        );

        await expect(
          page.getByRole("heading", { exact: true, level: 1, name: "Insights" })
        ).toBeVisible();
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);

        for (const session of SEEDED) {
          await expect(
            page.locator(`a[href="#/sessions/${session.sessionId}"]`).first()
          ).toBeAttached();
        }

        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(claudeHome, { recursive: true, force: true });
      fs.rmSync(codexHome, { recursive: true, force: true });
    }
  });
});
