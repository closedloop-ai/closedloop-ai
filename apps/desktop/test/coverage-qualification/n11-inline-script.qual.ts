import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { listFiles, QUALIFICATION_SUITE_DIR } from "./qualification-env";
import { row } from "./rows";

const SRC_ATTRIBUTE = /\bsrc\s*=/i;

const BUILT_RENDERER = path.resolve(
  QUALIFICATION_SUITE_DIR,
  "../../dist/renderer"
);
const SCRIPT_TAG = /<script\b([^>]*)>/gi;

export function inlineScripts(html: string): string[] {
  return [...html.matchAll(SCRIPT_TAG)]
    .filter((m) => !SRC_ATTRIBUTE.test(m[1] ?? ""))
    .map((m) => m[0]);
}

test(
  "N11 no inline script in the built renderer HTML",
  row("N11:inline-script"),
  () => {
    expect(
      inlineScripts(
        '<script type="module" src="a.js"></script><script>1</script>'
      )
    ).toEqual(["<script>"]);
    expect(
      fs.existsSync(BUILT_RENDERER),
      `the desktop build at ${BUILT_RENDERER}`
    ).toBe(true);
    const pages = listFiles(BUILT_RENDERER).filter((f) => f.endsWith(".html"));
    expect(pages.length).toBeGreaterThan(0);
    const found = pages.flatMap((page) =>
      inlineScripts(
        fs.readFileSync(path.join(BUILT_RENDERER, page), "utf8")
      ).map((tag) => `${page}: ${tag}`)
    );
    expect(found).toEqual([]);
  }
);
