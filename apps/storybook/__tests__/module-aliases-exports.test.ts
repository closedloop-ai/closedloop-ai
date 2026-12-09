import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { storybookModuleAliases } from "../.storybook/module-aliases";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const VITE_EXTENSIONS = [
  "",
  ".mjs",
  ".js",
  ".mts",
  ".ts",
  ".jsx",
  ".tsx",
  ".json",
];
const SOURCE_FILE = /\.(json|[cm]?[jt]sx?)$/;

const tempRoots: string[] = [];
afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("storybookModuleAliases honours package exports (ISS-13485)", () => {
  it("resolves every exported @repo subpath in this repo where Node does", () => {
    const checked = mismatchesAgainstNode(REPO_ROOT);

    expect(checked.mismatches).toEqual([]);
    expect(checked.specifiers).toContain("@repo/shared-platform/parse-env-ms");
  });

  it("gives an exact subpath precedence over a pattern, and a nested pattern over its parent", () => {
    const root = syntheticRepo({
      lib: {
        exports: {
          "./*": { types: "./src/*.ts", default: "./src/*.ts" },
          "./deep/*": "./other/deep/*.ts",
          "./special": "./lib/special.ts",
        },
        files: [
          "src/a.ts",
          "src/special.ts",
          "src/deep/b.ts",
          "other/deep/b.ts",
          "lib/special.ts",
        ],
      },
      single: {
        exports: { ".": "./src/index.ts" },
        files: ["src/index.ts"],
      },
      plain: { files: ["util.ts"] },
    });

    const checked = mismatchesAgainstNode(root);

    expect(checked.mismatches).toEqual([]);
    expect(checked.specifiers).toEqual(
      expect.arrayContaining([
        "@repo/lib/a",
        "@repo/lib/deep/b",
        "@repo/lib/special",
        "@repo/single",
      ])
    );
  });

  it("refuses an exports pattern a string alias cannot express", () => {
    const root = syntheticRepo({
      lib: { exports: { "./*.js": "./dist/*.js" }, files: ["dist/a.js"] },
    });

    expect(() => storybookModuleAliases(root)).toThrow(
      '@repo/lib\'s `exports` entry "./*.js"'
    );
  });
});

type SyntheticPackage = {
  exports?: Record<string, unknown>;
  files: string[];
};

function syntheticRepo(packages: Record<string, SyntheticPackage>): string {
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), "storybook-aliases-"))
  );
  tempRoots.push(root);
  for (const [dir, { exports, files }] of Object.entries(packages)) {
    const packageDir = path.join(root, "packages", dir);
    for (const file of files) {
      mkdirSync(path.dirname(path.join(packageDir, file)), { recursive: true });
      writeFileSync(path.join(packageDir, file), "export {};\n");
    }
    writeFileSync(
      path.join(packageDir, "package.json"),
      JSON.stringify({ name: `@repo/${dir}`, exports })
    );
  }
  return root;
}

function mismatchesAgainstNode(repoRoot: string) {
  const aliases = storybookModuleAliases(repoRoot);
  const specifiers: string[] = [];
  const mismatches: { specifier: string; node: string; alias?: string }[] = [];
  const packagesDir = path.join(repoRoot, "packages");
  for (const dir of readdirSync(packagesDir)) {
    const packageDir = path.join(packagesDir, dir);
    const manifestPath = path.join(packageDir, "package.json");
    if (!existsSync(manifestPath)) {
      continue;
    }
    const manifest: { name?: string; exports?: Record<string, unknown> } =
      JSON.parse(readFileSync(manifestPath, "utf8"));
    if (!(manifest.name?.startsWith("@repo/") && manifest.exports)) {
      continue;
    }
    const nodeRequire = createRequire(manifestPath);
    for (const specifier of candidateSpecifiers(
      manifest.name,
      manifest.exports,
      packageDir
    )) {
      const node = nodeResolve(nodeRequire, specifier);
      if (node === undefined) {
        continue;
      }
      specifiers.push(specifier);
      const alias = viteAliasResolve(aliases, specifier);
      if (alias !== node) {
        mismatches.push({ specifier, node, alias });
      }
    }
  }
  return { specifiers, mismatches };
}

function candidateSpecifiers(
  name: string,
  exports: Record<string, unknown>,
  packageDir: string
): Set<string> {
  const candidates = new Set(
    Object.keys(exports)
      .filter((key) => !key.includes("*"))
      .map((key) => `${name}${key.slice(1)}`)
  );
  for (const file of sourceFiles(packageDir)) {
    const stem = file.replace(SOURCE_FILE, "");
    candidates.add(`${name}/${stem}`);
    const [, ...rest] = stem.split("/");
    if (rest.length > 0) {
      candidates.add(`${name}/${rest.join("/")}`);
    }
  }
  return candidates;
}

function sourceFiles(dir: string, prefix = ""): string[] {
  return readdirSync(dir).flatMap((entry) => {
    if (entry === "node_modules" || entry === "dist") {
      return [];
    }
    const full = path.join(dir, entry);
    const relative = prefix ? `${prefix}/${entry}` : entry;
    if (statSync(full).isDirectory()) {
      return sourceFiles(full, relative);
    }
    return SOURCE_FILE.test(entry) ? [relative] : [];
  });
}

function nodeResolve(
  nodeRequire: NodeJS.Require,
  specifier: string
): string | undefined {
  try {
    return nodeRequire.resolve(specifier);
  } catch {
    return;
  }
}

function viteAliasResolve(
  aliases: Record<string, string>,
  specifier: string
): string | undefined {
  const match = Object.entries(aliases).find(
    ([find]) => specifier === find || specifier.startsWith(`${find}/`)
  );
  if (!match) {
    return;
  }
  const replaced = path.normalize(match[1] + specifier.slice(match[0].length));
  return VITE_EXTENSIONS.map((extension) => replaced + extension).find(
    (candidate) => existsSync(candidate) && statSync(candidate).isFile()
  );
}
