import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript6";
import { describe, expect, it } from "vitest";

const API_ROOT = process.cwd();

const SESSION_SERVICE_PATH = join(
  API_ROOT,
  "app",
  "agent-sessions",
  "service.ts"
);

function parse(path: string): ts.SourceFile {
  return ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
}

function collectIdentifiers(source: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      names.add(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

function collectImportedNames(source: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        names.add(element.name.text);
      }
    }
  }
  return names;
}

describe("FEA-3660: awaiting-input notification removed", () => {
  it("deletes the awaiting-input notifier + transition modules", () => {
    expect(
      existsSync(join(API_ROOT, "lib", "awaiting-input-notifications.ts"))
    ).toBe(false);
    expect(
      existsSync(join(API_ROOT, "lib", "awaiting-input-transition.ts"))
    ).toBe(false);
  });

  it("session-sync neither imports nor references the notification dispatcher", () => {
    const source = parse(SESSION_SERVICE_PATH);
    const imported = collectImportedNames(source);
    const referenced = collectIdentifiers(source);

    for (const symbol of [
      "dispatchAwaitingInputNotification",
      "isAwaitingInputTransition",
      "awaitingInputTransitions",
    ]) {
      expect(imported.has(symbol)).toBe(false);
      expect(referenced.has(symbol)).toBe(false);
    }
  });
});
