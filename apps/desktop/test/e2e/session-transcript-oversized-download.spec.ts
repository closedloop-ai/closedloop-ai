import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES } from "@repo/lib/security/transcript-line-limits.ts";
import { gotoHash, launchDesktopApp } from "./helpers/desktop-app";
import { seedClaudeTranscripts } from "./helpers/seed";

test("saves the entire local transcript from the skipped response row", async () => {
  test.setTimeout(180_000);
  const home = await mkdtemp(join(tmpdir(), "desktop-transcript-save-"));
  const sessionId = "desktop-transcript-save-e2e";
  const project = "transcript-save";
  const destination = join(home, "download.jsonl");
  try {
    const prompt = "Prompt before the oversized response";
    seedClaudeTranscripts(
      home,
      [{ sessionId, slug: sessionId, userText: prompt }],
      project
    );
    const source = join(home, "projects", project, `${sessionId}.jsonl`);
    const normalRecords = (await readFile(source, "utf8"))
      .trimEnd()
      .split("\n");
    const oversized = JSON.stringify({
      type: "oversized-synthetic-fixture",
      padding: "x".repeat(REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES),
    });
    const bytes = Buffer.from(
      [normalRecords[0], oversized, normalRecords[1], ""].join("\n")
    );
    await writeFile(source, bytes);
    const launched = await launchDesktopApp({
      userDataPrefix: "desktop-transcript-save-",
      env: { CLAUDE_HOME: home },
    });
    try {
      await launched.app.evaluate(({ dialog }, path) => {
        dialog.showSaveDialog = async () => ({
          canceled: false,
          filePath: path,
        });
      }, destination);
      await gotoHash(launched.page, `/sessions/${sessionId}`);
      await expect(
        launched.page.getByText(prompt, { exact: true })
      ).toBeVisible({ timeout: 60_000 });
      const button = launched.page.getByRole("button", {
        name: "Download transcript",
      });
      await expect(button).toHaveCount(1, { timeout: 60_000 });
      await button.click();
      await expect
        .poll(
          async () => {
            const saved = await readFile(destination).catch(() => null);
            return saved?.equals(bytes) ?? false;
          },
          { timeout: 60_000 }
        )
        .toBe(true);
    } finally {
      await launched.cleanup();
    }
  } finally {
    await rm(home, { force: true, recursive: true });
  }
});
