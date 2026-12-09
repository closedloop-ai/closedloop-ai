import { readFileSync } from "node:fs";
import path from "node:path";
import { ApiKeyScope } from "@repo/api/src/types/api-key";
import {
  ARTIFACT_BULK_ACTION_SCOPE,
  ArtifactBulkAction,
} from "@repo/api/src/types/artifact-bulk-action";
import ts from "typescript6";

export const RouteAuthMode = {
  Session: "session",
  ApiKeyOrSession: "api-key-or-session",
  ApiKey: "api-key",
} as const;
export type RouteAuthMode = (typeof RouteAuthMode)[keyof typeof RouteAuthMode];

export type RouteAuth =
  | { mode: typeof RouteAuthMode.Session }
  | {
      mode: typeof RouteAuthMode.ApiKey | typeof RouteAuthMode.ApiKeyOrSession;
      requiredScopes: readonly string[];
    };

const API_KEY_SCOPE_NAME = "ApiKeyScope";
const BULK_ACTION_SCOPE_TABLE_NAME = "ARTIFACT_BULK_ACTION_SCOPE";
const BULK_ACTION_NAME = "ArtifactBulkAction";

const AUTH_WRAPPER_MODULES = new Map<string, RouteAuthMode>([
  ["@/lib/auth/with-auth", RouteAuthMode.Session],
  ["@/lib/auth/with-any-auth", RouteAuthMode.ApiKeyOrSession],
  ["@/lib/auth/with-api-key-auth", RouteAuthMode.ApiKey],
]);

export function routeAuth(apiRoot: string, route: string): RouteAuth {
  const file = path.join(apiRoot, "app", route, "route.ts");
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  const wrappers = source.statements
    .filter(ts.isImportDeclaration)
    .flatMap(importedAuthWrappers);

  const [wrapper] = wrappers;
  if (wrappers.length !== 1 || !wrapper) {
    throw new Error(
      `app${route}/route.ts imports ${wrappers.length} auth wrappers; exactly one names the credential it accepts`
    );
  }
  if (wrapper.mode === RouteAuthMode.Session) {
    return { mode: wrapper.mode };
  }
  return {
    mode: wrapper.mode,
    requiredScopes: declaredApiKeyScopes(source, wrapper.localName, route),
  };
}

function importedAuthWrappers(
  statement: ts.ImportDeclaration
): { mode: RouteAuthMode; localName: string }[] {
  if (!ts.isStringLiteral(statement.moduleSpecifier)) {
    return [];
  }
  const mode = AUTH_WRAPPER_MODULES.get(statement.moduleSpecifier.text);
  const bindings = statement.importClause?.namedBindings;
  if (
    !(mode && bindings) ||
    statement.importClause?.isTypeOnly ||
    !ts.isNamedImports(bindings)
  ) {
    return [];
  }
  return bindings.elements
    .filter((element) => !element.isTypeOnly)
    .map((element) => ({ mode, localName: element.name.text }));
}

function declaredApiKeyScopes(
  source: ts.SourceFile,
  wrapperName: string,
  route: string
): readonly string[] {
  const scopes: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === wrapperName
    ) {
      scopes.push(...callRequiredScopes(node));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  if (scopes.length === 0) {
    throw new Error(
      `app${route}/route.ts hands \`${wrapperName}\` no \`requiredScopes\`, so this reader cannot say which scope its 403 reports. Declare the scopes on the route.`
    );
  }
  return scopes;
}

function callRequiredScopes(call: ts.CallExpression): string[] {
  const options = call.arguments[1];
  if (!(options && ts.isObjectLiteralExpression(options))) {
    return [];
  }
  return options.properties
    .filter(ts.isPropertyAssignment)
    .filter(
      (property) =>
        ts.isIdentifier(property.name) &&
        property.name.text === "requiredScopes"
    )
    .flatMap((property) =>
      ts.isArrayLiteralExpression(property.initializer)
        ? property.initializer.elements.map(scopeElementValue)
        : []
    );
}

function scopeElementValue(element: ts.Expression): string {
  if (ts.isStringLiteral(element)) {
    return element.text;
  }
  if (
    ts.isPropertyAccessExpression(element) &&
    ts.isIdentifier(element.expression) &&
    element.expression.text === API_KEY_SCOPE_NAME
  ) {
    return lookupMember(ApiKeyScope, element.name.text, element);
  }
  if (
    ts.isElementAccessExpression(element) &&
    ts.isIdentifier(element.expression) &&
    element.expression.text === BULK_ACTION_SCOPE_TABLE_NAME &&
    ts.isPropertyAccessExpression(element.argumentExpression) &&
    ts.isIdentifier(element.argumentExpression.expression) &&
    element.argumentExpression.expression.text === BULK_ACTION_NAME
  ) {
    const action = lookupMember(
      ArtifactBulkAction,
      element.argumentExpression.name.text,
      element
    );
    return lookupMember(ARTIFACT_BULK_ACTION_SCOPE, action, element);
  }
  throw new Error(
    `cannot read the scope \`${element.getText()}\`; name it as a string literal, an \`${API_KEY_SCOPE_NAME}\` member, or an \`${BULK_ACTION_SCOPE_TABLE_NAME}\` lookup.`
  );
}

function lookupMember(
  table: Readonly<Record<string, string>>,
  key: string,
  element: ts.Expression
): string {
  const value = table[key];
  if (value === undefined) {
    throw new Error(`\`${element.getText()}\` names no member \`${key}\``);
  }
  return value;
}
