import ts from "typescript6";

export const SERVER_FLAG_SOURCE_ROOTS: readonly string[] = [
  "apps/api/app",
  "apps/api/lib",
  "apps/mcp",
  "apps/relay",
];

export const SERVER_FLAG_CLIENT_METHOD = "isFeatureEnabled";

export const SERVER_FLAG_EVALUATORS: ReadonlySet<string> = new Set([
  "evaluateFeatureFlagForAnyIdentity",
  "evaluateServerFeatureFlagForDistinctId",
  "evaluateServerFeatureFlagForOrganization",
  "isFeatureFlagEnabledForAnyIdentity",
  "isFeatureFlagEnabledForDistinctId",
  "isFeatureFlagEnabledForGroup",
]);

export function serverGateCalleeName(
  node: ts.CallExpression,
  resolveImported: (local: string) => string
): string | undefined {
  const method = staticMethodName(node);
  if (method !== undefined) {
    return method === SERVER_FLAG_CLIENT_METHOD
      ? SERVER_FLAG_CLIENT_METHOD
      : undefined;
  }
  if (!ts.isIdentifier(node.expression)) {
    return undefined;
  }
  const name = resolveImported(node.expression.text);
  return isServerGateName(name) ? name : undefined;
}

export function staticMethodName(node: ts.CallExpression): string | undefined {
  if (ts.isPropertyAccessExpression(node.expression)) {
    return node.expression.name.text;
  }
  if (!ts.isElementAccessExpression(node.expression)) {
    return undefined;
  }
  const argument = node.expression.argumentExpression;
  return ts.isStringLiteralLike(argument) ? argument.text : undefined;
}

export function isServerGateName(name: string): boolean {
  return name === SERVER_FLAG_CLIENT_METHOD || SERVER_FLAG_EVALUATORS.has(name);
}

export const SERVER_FLAG_OPTIONS_EVALUATORS: ReadonlyMap<string, string> =
  new Map([["createMemoizedFeatureFlagGate", "flag"]]);

export function serverGateOptionsProperty(
  node: ts.CallExpression,
  resolveImported: (local: string) => string
): string | undefined {
  if (!ts.isIdentifier(node.expression)) {
    return undefined;
  }
  return SERVER_FLAG_OPTIONS_EVALUATORS.get(
    resolveImported(node.expression.text)
  );
}

export function optionsPropertyValue(
  options: ts.ObjectLiteralExpression,
  property: string
): ts.Expression | undefined {
  for (const member of options.properties) {
    if (member.name === undefined || !ts.isIdentifier(member.name)) {
      continue;
    }
    if (member.name.text !== property) {
      continue;
    }
    if (ts.isPropertyAssignment(member)) {
      return member.initializer;
    }
    if (ts.isShorthandPropertyAssignment(member)) {
      return member.name;
    }
  }
  return undefined;
}

export const SERVER_FLAG_DEFINERS: ReadonlySet<string> = new Set([
  "defineGrantFlag",
  "defineRestrictionFlag",
]);

export const SERVER_FLAG_DESCRIPTOR_KEY_PROPERTY = "key";

export const SERVER_FLAG_DESCRIPTOR_TYPE_NAMES: ReadonlySet<string> = new Set([
  "GrantFeatureFlag",
  "RegisteredServerFeatureFlag",
  "RestrictionFeatureFlag",
  "ServerFeatureFlag",
]);

export function serverFlagDefinerName(
  node: ts.CallExpression,
  resolveImported: (local: string) => string
): string | undefined {
  if (!ts.isIdentifier(node.expression)) {
    return undefined;
  }
  const name = resolveImported(node.expression.text);
  return SERVER_FLAG_DEFINERS.has(name) ? name : undefined;
}
