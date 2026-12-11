import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript6";
import { describe, expect, it } from "vitest";
import {
  FORKS_ONLY_FILES,
  ForksOnlyReason,
} from "../../../vitest.renderer.forks-only-files";

const DESKTOP_ROOT = resolve(import.meta.dirname, "../../..");
const RENDERER_ROOT = resolve(DESKTOP_ROOT, "src/renderer");
const TEST_FILE_PATTERN = /\.(test|spec)\.[cm]?[jt]sx?$/;

function testFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") {
        testFiles(path, out);
      }
    } else if (TEST_FILE_PATTERN.test(entry.name)) {
      out.push(path);
    }
  }
  return out;
}

function isProcessEnv(node: ts.Expression): boolean {
  return (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === "env" &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "process"
  );
}

function isProcessEnvTz(node: ts.Expression): boolean {
  if (ts.isPropertyAccessExpression(node)) {
    return node.name.text === "TZ" && isProcessEnv(node.expression);
  }
  if (ts.isElementAccessExpression(node)) {
    return (
      ts.isStringLiteralLike(node.argumentExpression) &&
      node.argumentExpression.text === "TZ" &&
      isProcessEnv(node.expression)
    );
  }
  return false;
}

function isStubEnvTz(node: ts.CallExpression): boolean {
  const [name] = node.arguments;
  return (
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "stubEnv" &&
    name !== undefined &&
    ts.isStringLiteralLike(name) &&
    name.text === "TZ"
  );
}

function writesProcessEnvTz(path: string): boolean {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  let found = false;
  const visit = (node: ts.Node) => {
    if (found) {
      return;
    }
    if (
      (ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        isProcessEnvTz(node.left)) ||
      (ts.isCallExpression(node) && isStubEnvTz(node))
    ) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("ISS-13894 FORKS_ONLY_FILES", () => {
  it("names only files that exist", () => {
    const missing = Object.keys(FORKS_ONLY_FILES).filter(
      (file) => !existsSync(resolve(DESKTOP_ROOT, file))
    );

    expect(missing).toEqual([]);
  });

  it("keys every test file that writes process.env.TZ as process-time-zone", () => {
    const writers = testFiles(RENDERER_ROOT)
      .filter(writesProcessEnvTz)
      .map((path) => relative(DESKTOP_ROOT, path));
    const unkeyed = writers.filter(
      (file) => FORKS_ONLY_FILES[file] !== ForksOnlyReason.ProcessTimeZone
    );

    expect(writers.length).toBeGreaterThan(0);
    expect(unkeyed).toEqual([]);
  });
});
