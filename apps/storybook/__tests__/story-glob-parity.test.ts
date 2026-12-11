import path from "node:path";
import ts from "typescript6";
import { describe, expect, it } from "vitest";
import { readTurboConfig } from "../../../scripts/lint/read-turbo-config";
import {
  STORYBOOK_DIR,
  storybookStoryPatterns,
  visitSource,
} from "./helpers/storybook-config-source";

const TESTS_DIR = import.meta.dirname;
const SWEEP_PATH = path.join(TESTS_DIR, "story-sweep.test.tsx");
const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const TURBO_JSON_PATH = path.join(REPO_ROOT, "turbo.json");
const SWEEP_TASK = "storybook#test";
const BRACE_GROUP_SUFFIX = /@\(([^)]+)\)$/;

describe("story sweep glob parity with .storybook/main.ts", () => {
  it("globs every story pattern Storybook indexes", () => {
    const indexed = expandPatterns(
      storybookStoryPatterns().filter((pattern) => !pattern.endsWith(".mdx")),
      STORYBOOK_DIR
    );
    const swept = new Set(expandPatterns(sweepPatterns(), TESTS_DIR));

    const missing = indexed.filter((pattern) => !swept.has(pattern));
    expect(
      missing,
      `Storybook indexes ${missing.join(", ")} but story-sweep.test.tsx does not glob it — those stories would never run while the suite stayed green`
    ).toEqual([]);
  });

  it("keeps the sweep task uncacheable", () => {
    const turbo = readTurboConfig<{
      tasks?: Record<string, { cache?: boolean }>;
    }>(TURBO_JSON_PATH);
    const task = turbo.tasks?.[SWEEP_TASK];

    expect(task, `turbo.json declares no \`${SWEEP_TASK}\` task`).toBeDefined();
    expect(
      task?.cache,
      `\`${SWEEP_TASK}\` must set \`"cache": false\` — its inputs are the whole story corpus's import graph, which no \`inputs\` list can track, so a cached pass cannot be trusted to have run the changed story`
    ).toBe(false);
  });

  it("reads non-empty pattern arrays out of both sources", () => {
    expect(storybookStoryPatterns().length).toBeGreaterThan(0);
    expect(sweepPatterns().length).toBeGreaterThan(0);
  });
});

function sweepPatterns(): string[] {
  const patterns: string[] = [];
  visitSource(SWEEP_PATH, (node) => {
    if (
      !(
        ts.isCallExpression(node) &&
        node.expression.getText() === "import.meta.glob"
      )
    ) {
      return;
    }
    const [first] = node.arguments;
    if (!(first && ts.isArrayLiteralExpression(first))) {
      throw new Error(
        `expected \`import.meta.glob\` in ${SWEEP_PATH} to take an array literal — ` +
          "the sweep's glob coverage cannot be verified"
      );
    }
    for (const element of first.elements) {
      if (!ts.isStringLiteral(element)) {
        throw new Error(
          `non-literal glob \`${element.getText()}\` in ${SWEEP_PATH} — ` +
            "Vite resolves these at transform time, so they must stay literal"
        );
      }
      patterns.push(element.text);
    }
  });

  return patterns;
}

function expandPatterns(patterns: string[], fromDir: string): string[] {
  const expanded: string[] = [];
  for (const pattern of patterns) {
    const braceMatch = BRACE_GROUP_SUFFIX.exec(pattern);
    if (braceMatch) {
      const stem = pattern.slice(0, braceMatch.index);
      for (const extension of braceMatch[1].split("|")) {
        expanded.push(path.resolve(fromDir, `${stem}${extension}`));
      }
      continue;
    }
    expanded.push(path.resolve(fromDir, pattern));
  }
  return expanded;
}
