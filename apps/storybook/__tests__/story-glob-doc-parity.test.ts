import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  STORYBOOK_DIR,
  storybookStoryPatterns,
} from "./helpers/storybook-config-source";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const ROOT_AGENTS_MD = path.join(REPO_ROOT, "AGENTS.md");
const STORYBOOK_AGENTS_MD = path.join(REPO_ROOT, "apps/storybook/AGENTS.md");
const APP_AGENTS_MD = path.join(REPO_ROOT, "apps/app/AGENTS.md");
const REVIEW_SOUL = path.join(REPO_ROOT, ".claude/review/soul.md");

const COUNT_STATING_DOCS = [
  ROOT_AGENTS_MD,
  STORYBOOK_AGENTS_MD,
  APP_AGENTS_MD,
  REVIEW_SOUL,
];

describe("storybook glob documentation parity with .storybook/main.ts", () => {
  it("states the real glob count everywhere it is claimed", () => {
    const actual = storybookStoryPatterns().length;
    const expectedWord = numberWord(actual);

    for (const docPath of COUNT_STATING_DOCS) {
      const text = readFileSync(docPath, "utf8");
      const relative = path.relative(REPO_ROOT, docPath);

      expect(
        countPhrasings(expectedWord).some((phrase) => text.includes(phrase)),
        `${relative} does not state "${expectedWord}" globs — \`.storybook/main.ts\` scans ${actual}, and a story outside those globs is silently never collected`
      ).toBe(true);

      for (const wrongWord of NUMBER_WORDS) {
        if (wrongWord === expectedWord) {
          continue;
        }
        const stale = countPhrasings(wrongWord).find((phrase) =>
          text.includes(phrase)
        );
        expect(
          stale,
          `${relative} claims "${stale}" but \`.storybook/main.ts\` scans ${actual}`
        ).toBeUndefined();
      }
    }
  });

  it("enumerates every scanned glob in apps/storybook/AGENTS.md", () => {
    const text = readFileSync(STORYBOOK_AGENTS_MD, "utf8");

    for (const pattern of repoRelativeStoryPatterns()) {
      expect(
        text.includes(`\`${pattern}\``),
        `apps/storybook/AGENTS.md does not list \`${pattern}\`, which \`.storybook/main.ts\` scans — an author reading the documented list would not know a story there is collected`
      ).toBe(true);
    }
  });

  it("documents no glob that main.ts does not scan", () => {
    const text = readFileSync(STORYBOOK_AGENTS_MD, "utf8");
    const scanned = new Set(repoRelativeStoryPatterns());

    for (const listed of listedStoryPatterns(text)) {
      expect(
        scanned.has(listed),
        `apps/storybook/AGENTS.md lists \`${listed}\` as a scan glob, but \`.storybook/main.ts\` does not scan it — a story placed there would never be collected`
      ).toBe(true);
    }
  });

  it("reads a non-empty pattern list out of both sides", () => {
    expect(storybookStoryPatterns().length).toBeGreaterThan(0);
    expect(
      listedStoryPatterns(readFileSync(STORYBOOK_AGENTS_MD, "utf8")).length
    ).toBeGreaterThan(0);
  });
});

function repoRelativeStoryPatterns(): string[] {
  return storybookStoryPatterns().map((pattern) =>
    path
      .relative(REPO_ROOT, path.resolve(STORYBOOK_DIR, pattern))
      .split(path.sep)
      .join("/")
  );
}

function listedStoryPatterns(text: string): string[] {
  const listed: string[] = [];
  const spans = text.split("`");
  for (let index = 1; index < spans.length; index += 2) {
    const span = spans[index];
    if (span?.includes("/*.stories.") || span?.endsWith("/*.mdx")) {
      listed.push(span);
    }
  }
  return listed;
}

function countPhrasings(word: string): string[] {
  return [`${word} globs`, `${word} Storybook globs`];
}

function numberWord(count: number): string {
  const word = NUMBER_WORDS[count];
  if (!word) {
    throw new Error(
      `no number word for ${count} globs — extend NUMBER_WORDS alongside the docs`
    );
  }
  return word;
}

const NUMBER_WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
];
