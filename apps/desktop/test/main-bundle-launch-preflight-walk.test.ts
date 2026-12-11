import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, test } from "vitest";
import {
  findUnresolvedBundleImports,
  missingEntryMessage,
  unresolvedImportsMessage,
} from "../scripts/main-bundle-launch-preflight-lib.mjs";

type Resolver = (specifier: string, parentUrl: string) => string;

const fixtureRoots: string[] = [];

afterAll(() => {
  for (const root of fixtureRoots) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("findUnresolvedBundleImports (ISS-13068)", () => {
  test("follows relative chunks once each, even through a cycle", () => {
    const root = fixture({
      "index.js": `import "./a.js";\nimport "./b.js";`,
      "a.js": `import "./b.js";\nimport "pkg-from-a";`,
      "b.js": `import "./a.js";\nimport "pkg-from-b";`,
    });
    const calls: string[] = [];
    const resolver: Resolver = (specifier) => {
      calls.push(specifier);
      return `node:${specifier}`;
    };

    const unresolved = findUnresolvedBundleImports(
      path.join(root, "index.js"),
      resolver
    );

    assert.deepEqual(unresolved, []);
    assert.deepEqual([...calls].sort(), ["pkg-from-a", "pkg-from-b"]);
  });

  test("a relative import of a missing file or a directory is 'no such chunk'", () => {
    const root = fixture({
      "index.js": `import "./gone.js";\nexport * from "./dir";`,
    });
    mkdirSync(path.join(root, "dir"));
    const entry = path.join(root, "index.js");

    const unresolved = findUnresolvedBundleImports(entry, unreachable);

    assert.deepEqual(unresolved, [
      { importer: entry, specifier: "./gone.js", reason: "no such chunk" },
      { importer: entry, specifier: "./dir", reason: "no such chunk" },
    ]);
  });

  test("electron and its subpaths are skipped without asking the resolver", () => {
    const root = fixture({
      "index.js": [
        `import { app } from "electron";`,
        `import { ipcMain } from "electron/main";`,
      ].join("\n"),
    });

    const unresolved = findUnresolvedBundleImports(
      path.join(root, "index.js"),
      unreachable
    );

    assert.deepEqual(unresolved, []);
  });

  test("a package whose name only starts with electron is still resolved", () => {
    const root = fixture({ "index.js": `import "electron-store";` });
    const entry = path.join(root, "index.js");

    const unresolved = findUnresolvedBundleImports(entry, () => {
      throw new Error("Cannot find package 'electron-store'\nstack line");
    });

    assert.deepEqual(unresolved, [
      {
        importer: entry,
        specifier: "electron-store",
        reason: "Cannot find package 'electron-store'",
      },
    ]);
  });

  test("the resolver receives the importer's file URL", () => {
    const root = fixture({ "index.js": `import "pkg";` });
    const entry = path.join(root, "index.js");
    const parents: string[] = [];

    findUnresolvedBundleImports(entry, (_specifier, parentUrl) => {
      parents.push(parentUrl);
      return "node:pkg";
    });

    assert.deepEqual(parents, [pathToFileURL(entry).href]);
  });

  test("a non-Error throw is reported through String()", () => {
    const root = fixture({ "index.js": `import "pkg";` });
    const entry = path.join(root, "index.js");

    const unresolved = findUnresolvedBundleImports(entry, () => {
      // biome-ignore lint/style/useThrowOnlyError: the non-Error arm is the behavior under test
      throw "plain string failure";
    });

    assert.deepEqual(unresolved, [
      { importer: entry, specifier: "pkg", reason: "plain string failure" },
    ]);
  });

  test("each file-URL outcome: missing, TypeScript source, loadable", () => {
    const root = fixture({
      "index.js": [
        `import "pkg-missing";`,
        `import "pkg-ts";`,
        `import "pkg-ok";`,
      ].join("\n"),
      "real.ts": "export {};",
      "real.js": "export {};",
    });
    const entry = path.join(root, "index.js");
    const targets: Record<string, string> = {
      "pkg-missing": path.join(root, "absent.js"),
      "pkg-ts": path.join(root, "real.ts"),
      "pkg-ok": path.join(root, "real.js"),
    };

    const unresolved = findUnresolvedBundleImports(
      entry,
      (specifier) => pathToFileURL(targets[specifier]).href
    );

    assert.deepEqual(unresolved, [
      {
        importer: entry,
        specifier: "pkg-missing",
        reason: `resolves to missing ${targets["pkg-missing"]}`,
      },
      {
        importer: entry,
        specifier: "pkg-ts",
        reason: `resolves to TypeScript source ${targets["pkg-ts"]}, which Node cannot load`,
      },
    ]);
  });

  test("reads export-from, literal and template dynamic imports; ignores the rest", () => {
    const root = fixture({
      "index.js": [
        `export { x } from "pkg-export";`,
        "const y = 1;",
        "export { y };",
        "import(`pkg-template`);",
        `import("pkg-dynamic");`,
        `const name = "pkg-variable";`,
        "import(name);",
        "import();",
        `require("pkg-require");`,
      ].join("\n"),
    });
    const calls: string[] = [];

    findUnresolvedBundleImports(path.join(root, "index.js"), (specifier) => {
      calls.push(specifier);
      return `node:${specifier}`;
    });

    assert.deepEqual(calls, ["pkg-export", "pkg-template", "pkg-dynamic"]);
  });
});

describe("preflight messages (ISS-13068)", () => {
  test("missingEntryMessage names the entry and the rebuild command", () => {
    assert.equal(
      missingEntryMessage("/x/dist/main/index.js"),
      "desktop launch preflight: /x/dist/main/index.js does not exist, so Electron was not started. Build this checkout first: pnpm -C apps/desktop build"
    );
  });

  test("unresolvedImportsMessage lists each import relative to the entry dir", () => {
    const entry = "/x/dist/main/index.js";

    const message = unresolvedImportsMessage(entry, [
      {
        importer: "/x/dist/main/chunks/startup.js",
        specifier: "@repo/app/flags",
        reason: "no such chunk",
      },
      { importer: entry, specifier: "./gone.js", reason: "no such chunk" },
    ]);

    assert.equal(
      message,
      [
        "desktop launch preflight: /x/dist/main/index.js cannot load, so Electron was not started.",
        `  chunks/startup.js imports "@repo/app/flags" (no such chunk)`,
        `  index.js imports "./gone.js" (no such chunk)`,
        "Rebuild this checkout (pnpm -C apps/desktop build). If a clean build still fails, the main process imports a package the main bundle leaves external; see WORKSPACE_INLINE in apps/desktop/vite.main.config.ts.",
      ].join("\n")
    );
  });
});

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "preflight-walk-"));
  fixtureRoots.push(root);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(root, name), content);
  }
  return root;
}

function unreachable(specifier: string): string {
  throw new Error(`resolver must not be called for ${specifier}`);
}
