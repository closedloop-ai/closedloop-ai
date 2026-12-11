import ts from "typescript6";
import { describe, expect, it } from "vitest";
import { parseMigrateScript } from "./test-helpers/migrate-script-ast";

const COMPLETION_HELPER = "formatMigrateCompletionLine";
const UNQUALIFIED_SUCCESS_FRAGMENT = "Migrations completed";

type ConsoleLogArgument = {
  calleeName: string | null;
  literalText: string | null;
};

function isConsoleLogCallee(expression: ts.Expression): boolean {
  return (
    ts.isPropertyAccessExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === "console" &&
    expression.name.text === "log"
  );
}

function describeArgument(argument: ts.Expression): ConsoleLogArgument {
  if (ts.isCallExpression(argument) && ts.isIdentifier(argument.expression)) {
    return { calleeName: argument.expression.text, literalText: null };
  }
  if (
    ts.isStringLiteral(argument) ||
    ts.isNoSubstitutionTemplateLiteral(argument)
  ) {
    return { calleeName: null, literalText: argument.text };
  }
  return { calleeName: null, literalText: null };
}

function collectConsoleLogArguments(
  sourceFile: ts.SourceFile
): ConsoleLogArgument[] {
  const found: ConsoleLogArgument[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      isConsoleLogCallee(node.expression) &&
      node.arguments.length > 0
    ) {
      found.push(describeArgument(node.arguments[0]));
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(sourceFile, visit);
  return found;
}

describe("migrate.ts completion-line wiring (ISS-4601 AC #1)", () => {
  it("routes BOTH terminal success lines through formatMigrateCompletionLine", () => {
    const logs = collectConsoleLogArguments(parseMigrateScript());

    const throughHelper = logs.filter(
      (log) => log.calleeName === COMPLETION_HELPER
    );
    expect(throughHelper).toHaveLength(2);
  });

  it("never logs an unqualified completion claim as a bare literal", () => {
    const logs = collectConsoleLogArguments(parseMigrateScript());

    const hardcodedClaims: string[] = [];
    for (const log of logs) {
      if (log.literalText?.includes(UNQUALIFIED_SUCCESS_FRAGMENT)) {
        hardcodedClaims.push(log.literalText);
      }
    }
    expect(hardcodedClaims).toEqual([]);
  });

  it("imports the helper it is asserted to call", () => {
    const sourceFile = parseMigrateScript();
    const importedFrom: string[] = [];
    ts.forEachChild(sourceFile, (node) => {
      if (
        !(
          ts.isImportDeclaration(node) &&
          ts.isStringLiteral(node.moduleSpecifier)
        )
      ) {
        return;
      }
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          if (element.name.text === COMPLETION_HELPER) {
            importedFrom.push(node.moduleSpecifier.text);
          }
        }
      }
    });

    expect(importedFrom).toEqual(["./invalid-index-sweep"]);
  });
});
