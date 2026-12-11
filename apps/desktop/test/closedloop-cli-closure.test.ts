import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  ELECTRON_ONLY_PACKAGES,
  packageOfSpecifier,
  walkBundleClosure,
} from "../scripts/closedloop-cli-closure.mjs";

describe("packageOfSpecifier", () => {
  test("names the package of a bare specifier, scoped or not, and its subpaths", () => {
    assert.equal(packageOfSpecifier("zod"), "zod");
    assert.equal(packageOfSpecifier("zod/v4"), "zod");
    assert.equal(packageOfSpecifier("@libsql/client"), "@libsql/client");
    assert.equal(packageOfSpecifier("@libsql/client/web"), "@libsql/client");
  });

  test("returns null for relative paths, absolute paths and Node builtins", () => {
    assert.equal(packageOfSpecifier("./chunks/a.js"), null);
    assert.equal(packageOfSpecifier("../shared.js"), null);
    assert.equal(packageOfSpecifier("/abs/file.js"), null);
    assert.equal(packageOfSpecifier("node:fs"), null);
    assert.equal(packageOfSpecifier("path"), null);
  });
});

describe("walkBundleClosure", () => {
  test("follows static imports, re-exports, dynamic imports and worker URLs", () => {
    const bundle: Record<string, string> = {
      "closedloop.js": [
        'import { a } from "./chunks/a.js";',
        'import fs from "node:fs";',
        'export * from "./chunks/reexported.js";',
        'const lazy = () => import("./chunks/lazy.js");',
      ].join("\n"),
      "daemon.js": [
        'import { a } from "./chunks/a.js";',
        'const worker = new URL("./workers/sync-worker.js", import.meta.url);',
      ].join("\n"),
      "chunks/a.js": 'import { z } from "zod";\nimport "../chunks/b.js";',
      "chunks/b.js": 'import { createClient } from "@libsql/client";',
      "chunks/reexported.js": "",
      "chunks/lazy.js": 'import "@scope/pkg/subpath";',
      "workers/sync-worker.js": 'import "./helper.js";',
      "workers/helper.js": "",
    };

    const closure = walkBundleClosure({
      entries: ["closedloop.js", "daemon.js"],
      readFile: (file) => {
        const source = bundle[file];
        if (source === undefined) {
          throw new Error(`walked to a file the bundle does not have: ${file}`);
        }
        return source;
      },
    });

    assert.deepEqual(closure.files, [
      "chunks/a.js",
      "chunks/b.js",
      "chunks/lazy.js",
      "chunks/reexported.js",
      "closedloop.js",
      "daemon.js",
      "workers/helper.js",
      "workers/sync-worker.js",
    ]);
    assert.deepEqual(closure.packages, ["@libsql/client", "@scope/pkg", "zod"]);
  });

  test("follows a worker URL that climbs out of the spawning file's directory", () => {
    const bundle: Record<string, string> = {
      "chunks/runner.js":
        'const worker = new URL("../workers/x.js", import.meta.url);',
      "workers/x.js": "",
    };

    const closure = walkBundleClosure({
      entries: ["chunks/runner.js"],
      readFile: (file) => bundle[file] ?? "",
    });

    assert.deepEqual(closure.files, ["chunks/runner.js", "workers/x.js"]);
  });

  test("reads each file once even when several files import it", () => {
    const reads: string[] = [];
    walkBundleClosure({
      entries: ["a.js", "b.js"],
      readFile: (file) => {
        reads.push(file);
        return file === "shared.js" ? "" : 'import "./shared.js";';
      },
    });
    assert.deepEqual(
      reads.filter((file) => file === "shared.js"),
      ["shared.js"]
    );
  });

  test("leaves a dynamically imported Electron-only package out of the closure", () => {
    const closure = walkBundleClosure({
      entries: ["daemon.js"],
      readFile: () => 'const store = await import("electron-store");',
    });
    assert.deepEqual(closure.packages, []);
  });

  test("refuses a static import of every Electron-only package", () => {
    for (const packageName of ELECTRON_ONLY_PACKAGES) {
      assert.throws(
        () =>
          walkBundleClosure({
            entries: ["daemon.js"],
            readFile: () => `import x from "${packageName}";`,
          }),
        new RegExp(`daemon\\.js statically imports ${packageName},`)
      );
    }
  });
});
