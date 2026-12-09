// @vitest-environment node
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { collectFindings } from "../scripts/check-story-rules.mjs";
import { UNREGISTERED_VIEWPORT_RULE } from "../scripts/story-rules-viewport.mjs";

const fixture = vi.hoisted(() => ({ root: "", storyFile: "" }));
const PHONE = "390-844";
const TABLET_PORTRAIT = "768-1024";
const STORIES_DIR = "apps/storybook/stories";

vi.mock("../scripts/story-rules-release.mjs", async (importOriginal) => {
  const { mkdtempSync: makeTemp } = await import("node:fs");
  const { tmpdir: tempDir } = await import("node:os");
  const { join } = await import("node:path");
  fixture.root = makeTemp(join(tempDir(), "story-viewport-wiring-"));
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    repoRoot: fixture.root,
  };
});

vi.mock("../scripts/story-rules-preview.mjs", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  definedFlagKeys: () => new Set<string>(),
}));

vi.mock("../scripts/sync-component-catalog.mjs", () => ({
  buildCatalogData: () => ({
    designSystemEntries: [],
    appEntries: [],
    appCoreEntries: [],
    desktopEntries: [],
  }),
  collectAppCoreStoryFiles: () => [],
  collectDesktopStoryFiles: () => [],
  collectRootStoryFiles: () => [fixture.storyFile],
}));

afterAll(() => {
  rmSync(fixture.root, { recursive: true, force: true });
});

function writeFixture(relativePath: string, lines: string[]): string {
  const file = path.join(fixture.root, relativePath);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, lines.join("\n"));
  return file;
}

it("reports the viewport requests of a story and of a helper beside it", () => {
  writeFixture("apps/storybook/.storybook/preview.tsx", ["export default {};"]);
  fixture.storyFile = writeFixture(`${STORIES_DIR}/narrow.stories.tsx`, [
    'export default { title: "Patterns/Narrow" };',
    `export const Narrow = { globals: { viewport: { value: "${PHONE}" } } };`,
  ]);
  writeFixture(`${STORIES_DIR}/narrow-pattern-stories.tsx`, [
    `export const tablet = { globals: { viewport: { value: "${TABLET_PORTRAIT}" } } };`,
  ]);

  const keys = collectFindings()
    .findings.filter((finding) => finding.rule === UNREGISTERED_VIEWPORT_RULE)
    .map((finding) => finding.key);

  expect(keys).toEqual([
    `${STORIES_DIR}/narrow-pattern-stories.tsx#${TABLET_PORTRAIT}`,
    `${STORIES_DIR}/narrow.stories.tsx#${PHONE}`,
  ]);
});
