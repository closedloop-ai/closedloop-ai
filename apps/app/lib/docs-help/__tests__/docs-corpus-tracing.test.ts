import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { collectMdxFiles, resolveDocsRoot } from "../docs-corpus";
import { DOCS_CORPUS_TRACE_GLOB } from "../docs-corpus-trace-glob";

const APP_DIR = path.join(import.meta.dirname, "..", "..", "..");

describe("the docs corpus is traced into the Help route handlers", () => {
  it("resolves from apps/app to a corpus with files in it", () => {
    const root = path.join(
      APP_DIR,
      DOCS_CORPUS_TRACE_GLOB.replace("/**/*", "")
    );

    expect(existsSync(root), `${root} does not exist`).toBe(true);
    expect(root).toBe(resolveDocsRoot(APP_DIR));
    expect(collectMdxFiles(root).length).toBeGreaterThan(0);
  });

  it("is spelled relative to the app, not to the monorepo root", () => {
    expect(DOCS_CORPUS_TRACE_GLOB.startsWith("./apps/")).toBe(false);
    expect(
      existsSync(path.join(APP_DIR, "apps", "web", "content", "docs"))
    ).toBe(false);
  });
});
