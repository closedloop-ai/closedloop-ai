import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const RESOLVER_ENTRY = pathToFileURL(
  path.join(
    import.meta.dirname,
    "..",
    "prisma-runtime",
    "esm-store-resolver.mjs"
  )
).href;

const root = mkdtempSync(path.join(tmpdir(), "esm-store-resolver-"));
const store = path.join(root, "node_modules", ".pnpm");

function writeStorePackage(
  storeEntry: string,
  packageName: string,
  manifest: Record<string, unknown>,
  files: Record<string, string>
): string {
  const packageDir = path.join(
    store,
    storeEntry,
    "node_modules",
    ...packageName.split("/")
  );
  mkdirSync(packageDir, { recursive: true });
  writeFileSync(
    path.join(packageDir, "package.json"),
    JSON.stringify({
      name: packageName,
      type: "module",
      main: "index.js",
      ...manifest,
    })
  );
  for (const [name, contents] of Object.entries(files)) {
    writeFileSync(path.join(packageDir, name), contents);
  }
  return packageDir;
}

const appDir = writeStorePackage(
  "app@1.0.0",
  "app",
  { dependencies: { left: "^2.0.0" } },
  {
    "index.js": [
      'import { which as left } from "left";',
      'import { which as right } from "right";',
      'import { which as hoistedOnly } from "hoisted-only";',
      "process.stdout.write([left, right, hoistedOnly].join(','));",
    ].join("\n"),
  }
);
writeStorePackage(
  "left@1.5.0",
  "left",
  { version: "1.5.0" },
  { "index.js": 'export const which = "left@1";' }
);
writeStorePackage(
  "left@2.3.0",
  "left",
  { version: "2.3.0" },
  { "index.js": 'export const which = "left@2";' }
);
writeStorePackage(
  "right@4.0.0",
  "right",
  { version: "4.0.0" },
  { "index.js": 'export const which = "right@4";' }
);
const hoistedOnlyDir = path.join(root, "elsewhere", "hoisted-only");
mkdirSync(hoistedOnlyDir, { recursive: true });
writeFileSync(
  path.join(hoistedOnlyDir, "package.json"),
  JSON.stringify({ name: "hoisted-only", type: "module", main: "index.js" })
);
writeFileSync(
  path.join(hoistedOnlyDir, "index.js"),
  'export const which = "hoisted-only";'
);
const hoisted = path.join(store, "node_modules");
mkdirSync(hoisted, { recursive: true });
symlinkSync(
  path.join("..", "left@1.5.0", "node_modules", "left"),
  path.join(hoisted, "left"),
  "dir"
);
symlinkSync(hoistedOnlyDir, path.join(hoisted, "hoisted-only"), "dir");

const nodePath = [
  path.join(store, "app@1.0.0", "node_modules"),
  path.join(store, "left@1.5.0", "node_modules"),
  path.join(store, "left@2.3.0", "node_modules"),
  path.join(store, "right@4.0.0", "node_modules"),
  path.join(root, "node_modules"),
  "/opt/nodejs/node_modules",
].join(path.delimiter);

function runEntry(withResolver: boolean) {
  const args = withResolver ? ["--import", RESOLVER_ENTRY] : [];
  return spawnSync(process.execPath, [...args, path.join(appDir, "index.js")], {
    encoding: "utf8",
    env: { ...process.env, NODE_PATH: nodePath, NODE_OPTIONS: "" },
    timeout: 30_000,
  });
}

afterAll(() => {
  rmSync(root, { force: true, recursive: true });
});

describe("esm-store-resolver", () => {
  it("without the preload, the walk-up finds the wrong `left` and no `right` at all", () => {
    const spawned = runEntry(false);

    expect(spawned.status).not.toBe(0);
    expect(spawned.stderr).toContain("ERR_MODULE_NOT_FOUND");
    expect(spawned.stderr).toContain("'right'");
  });

  it("with the preload: declared major over the hoisted copy, store fallback for the undeclared, default left alone", () => {
    const spawned = runEntry(true);

    expect(spawned.stderr).toBe("");
    expect(spawned.status).toBe(0);
    expect(spawned.stdout).toBe("left@2,right@4,hoisted-only");
  });
});
