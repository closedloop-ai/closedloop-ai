import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  importsOf,
  parseSourceFileAt,
} from "@repo/app/shared/testing/source-ast";
import { describe, expect, it } from "vitest";

const AGENTS_DIR = join(import.meta.dirname, "..");
const WORKSPACE_DIR = join(AGENTS_DIR, "components", "workspace");
const LIB_DIR = join(AGENTS_DIR, "lib");

const PROTOTYPE_CHROME_FILES = [
  "app-shell.tsx",
  "app-sidebar.tsx",
  "version-switcher.tsx",
  "agents-workspace.tsx",
];

const TYPESCRIPT_SOURCE_RE = /\.(ts|tsx)$/;

const COMPONENT_META_ALLOWED_PREFIX_RE =
  /^(@repo\/api|@repo\/design-system|@repo\/app|lucide-react|react|\.)/;

const PROTOTYPE_SLICE_PATH = "apps/prototypes";

function listSourceFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      return listSourceFiles(path);
    }
    return TYPESCRIPT_SOURCE_RE.test(path) ? [path] : [];
  });
}

function listProductionSourceFiles(dir: string): string[] {
  return listSourceFiles(dir).filter(
    (filePath) =>
      !(filePath.includes("__tests__") || filePath.endsWith(".stories.tsx"))
  );
}

describe("no-prototype-chrome guardrail (T-3.8 / AC-005)", () => {
  it("no file in packages/app/agents/ imports from apps/prototypes/", () => {
    const files = listProductionSourceFiles(AGENTS_DIR);
    const violations = files
      .filter((filePath) =>
        importsOf(parseSourceFileAt(filePath)).some(({ specifier }) =>
          specifier.includes(PROTOTYPE_SLICE_PATH)
        )
      )
      .map((filePath) => filePath.replace(`${AGENTS_DIR}/`, "agents/"));

    expect(violations).toEqual([]);
    expect(files.length).toBeGreaterThan(0);
  }, 60_000);

  it("prototype chrome files were NOT ported into the workspace slice", () => {
    for (const fileName of PROTOTYPE_CHROME_FILES) {
      const targetPath = join(WORKSPACE_DIR, fileName);
      expect(
        existsSync(targetPath),
        `Prototype chrome file was copied into the production slice: ${fileName}. ` +
          "Remove it — production uses the real design-system components."
      ).toBe(false);
    }
  });

  it("component-meta.tsx imports only from @repo/api, @repo/design-system, lucide-react, or slice-relative paths", () => {
    const importSpecifiers = importsOf(
      parseSourceFileAt(join(LIB_DIR, "component-meta.tsx"))
    ).map(({ specifier }) => specifier);

    expect(importSpecifiers.length).toBeGreaterThan(0);

    expect(
      importSpecifiers.filter((specifier) =>
        specifier.includes(PROTOTYPE_SLICE_PATH)
      )
    ).toEqual([]);

    expect(
      importSpecifiers.filter(
        (specifier) => !COMPONENT_META_ALLOWED_PREFIX_RE.test(specifier)
      )
    ).toEqual([]);
  });
});
