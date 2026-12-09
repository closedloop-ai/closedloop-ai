// @ts-check
import { builtinModules } from "node:module";
import path from "node:path";
import ts from "typescript6";

const WORKER_URL_PATTERN =
  /new URL\(\s*["'`](\.\.?\/[^"'`]+\.js)["'`]\s*,\s*import\.meta\.url\s*\)/g;
const SCOPED_PACKAGE_PATTERN = /^(@[^/]+\/[^/]+)/;
const UNSCOPED_PACKAGE_PATTERN = /^([^/]+)/;
const NODE_BUILTINS = new Set(builtinModules);

export const ELECTRON_ONLY_PACKAGES = new Set([
  "electron",
  "electron-log",
  "electron-store",
  "electron-updater",
]);

/**
 * Package name of a bare specifier, or `null` for a relative path or a builtin.
 * @param {string} specifier
 */
export function packageOfSpecifier(specifier) {
  if (specifier.startsWith(".") || specifier.startsWith("/")) {
    return null;
  }
  if (specifier.startsWith("node:") || NODE_BUILTINS.has(specifier)) {
    return null;
  }
  const match =
    SCOPED_PACKAGE_PATTERN.exec(specifier) ??
    UNSCOPED_PACKAGE_PATTERN.exec(specifier);
  return match?.[1] ?? null;
}

/**
 * Every file reachable from `entries` through imports and the
 * `new URL("./x.js", import.meta.url)` or `new URL("../x.js", import.meta.url)`
 * form workers are spawned by, and every package those files import.
 *
 * A dynamic import of an Electron-only package is allowed and left out: that is
 * how `util/persistent-store.ts` reaches `electron-store` inside Electron alone.
 * A static one means the daemon cannot link under Node, so it throws.
 *
 * @param {{
 *   entries: readonly string[],
 *   readFile: (relativePath: string) => string,
 * }} input
 * @returns {{ files: string[], packages: string[] }}
 */
export function walkBundleClosure({ entries, readFile }) {
  const files = new Set();
  const packages = new Set();
  const pending = [...entries];
  while (pending.length > 0) {
    const file = /** @type {string} */ (pending.pop());
    if (files.has(file)) {
      continue;
    }
    files.add(file);
    const source = readFile(file);
    for (const imported of readImports(source)) {
      const next = followImport(file, imported, packages);
      if (next !== null) {
        pending.push(next);
      }
    }
    for (const worker of source.matchAll(WORKER_URL_PATTERN)) {
      pending.push(
        path.posix.normalize(
          path.posix.join(
            path.posix.dirname(file),
            /** @type {string} */ (worker[1])
          )
        )
      );
    }
  }
  return { files: [...files].sort(), packages: [...packages].sort() };
}

/**
 * Records a package import, or returns the relative file it names.
 *
 * @param {string} file
 * @param {{ fileName: string, dynamic: boolean }} imported
 * @param {Set<string>} packages
 * @returns {string | null}
 */
function followImport(file, { fileName, dynamic }, packages) {
  const packageName = packageOfSpecifier(fileName);
  if (packageName === null) {
    return fileName.startsWith(".")
      ? path.posix.normalize(
          path.posix.join(path.posix.dirname(file), fileName)
        )
      : null;
  }
  if (!ELECTRON_ONLY_PACKAGES.has(packageName)) {
    packages.add(packageName);
  } else if (!dynamic) {
    throw new Error(
      `${file} statically imports ${fileName}, which does not load under plain Node.`
    );
  }
  return null;
}

/** @param {string} source */
function readImports(source) {
  const sourceFile = ts.createSourceFile(
    "bundle.js",
    source,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.JS
  );
  /** @type {{ fileName: string, dynamic: boolean }[]} */
  const imports = [];
  /** @param {import("typescript6").Node} node */
  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      imports.push({ fileName: node.moduleSpecifier.text, dynamic: false });
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      imports.push({ fileName: node.arguments[0].text, dynamic: true });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return imports;
}
