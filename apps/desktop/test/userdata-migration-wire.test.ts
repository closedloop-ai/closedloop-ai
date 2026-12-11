import assert from "node:assert/strict";
import { join } from "node:path";
import ts from "typescript6";
import { test } from "vitest";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

const STARTUP_PATH = join(import.meta.dirname, "../src/main/startup.ts");
const MIGRATION_CALLEE = "migrateLegacyUserDataDirectory";

test("startup supplies appName to the migration from app.getName(), never a literal", () => {
  const appNameArguments = migrationCallProperties("appName");

  assert.ok(
    appNameArguments.length > 0,
    `startup.ts must call ${MIGRATION_CALLEE}() with an options object`
  );
  for (const appNameArgument of appNameArguments) {
    assert.ok(
      appNameArgument,
      `every ${MIGRATION_CALLEE}() call must pass an \`appName\` property — without it the redirect guard cannot tell a chosen profile from the default one`
    );
    assert.ok(
      ts.isCallExpression(appNameArgument) &&
        ts.isPropertyAccessExpression(appNameArgument.expression) &&
        ts.isIdentifier(appNameArgument.expression.name) &&
        appNameArgument.expression.name.text === "getName",
      "appName must be `app.getName()` — a restated string literal drifts from the `app.setName` that actually decides the userData path, and a wrong value silently skips the migration for every legacy install"
    );
  }
});

test("startup reads appData for the migration rather than deriving it from userData", () => {
  const appDataArguments = migrationCallProperties("appDataPath");

  assert.ok(
    appDataArguments.length > 0,
    `startup.ts must call ${MIGRATION_CALLEE}() with an options object`
  );
  for (const appDataArgument of appDataArguments) {
    assert.ok(
      appDataArgument,
      `every ${MIGRATION_CALLEE}() call must pass \`appDataPath\``
    );
    assert.ok(
      ts.isCallExpression(appDataArgument) &&
        appDataArgument.arguments.length === 1 &&
        ts.isStringLiteral(appDataArgument.arguments[0]) &&
        appDataArgument.arguments[0].text === "appData",
      'appDataPath must come from `app.getPath("appData")`. Deriving it from `userData` instead would make the two sides of the guard move together, so a redirected profile would compare equal to its own parent and the guard would never fire — the exact defect ISS-8955 fixes'
    );
  }
});

function migrationCallProperties(name: string): (ts.Expression | undefined)[] {
  const perCall: (ts.Expression | undefined)[] = [];
  forEachNode(parseTypeScriptFile(STARTUP_PATH), (node) => {
    if (
      !(
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === MIGRATION_CALLEE
      )
    ) {
      return;
    }
    const [options] = node.arguments;
    if (!(options && ts.isObjectLiteralExpression(options))) {
      perCall.push(undefined);
      return;
    }
    let initializer: ts.Expression | undefined;
    for (const property of options.properties) {
      if (
        ts.isPropertyAssignment(property) &&
        ts.isIdentifier(property.name) &&
        property.name.text === name
      ) {
        initializer = property.initializer;
      }
    }
    perCall.push(initializer);
  });
  return perCall;
}
