import ts from "typescript6";
import { functionName, MODULE_SCOPE } from "./main-thread-symbol-guard.js";

export function isNonValueSubtree(node: ts.Node): boolean {
  return (
    ts.isTypeNode(node) ||
    ts.isImportDeclaration(node) ||
    ts.isExportDeclaration(node) ||
    ts.isImportEqualsDeclaration(node) ||
    ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node)
  );
}

export function isDeclarationName(node: ts.Node): boolean {
  const parent = node.parent;
  if (parent === undefined) {
    return false;
  }
  for (const isKind of DECLARATION_GUARDS) {
    if (isKind(parent)) {
      return parent.name === node;
    }
  }
  return false;
}

const DECLARATION_GUARDS: readonly ((
  node: ts.Node
) => node is ts.NamedDeclaration)[] = [
  ts.isVariableDeclaration,
  ts.isParameter,
  ts.isFunctionDeclaration,
  ts.isFunctionExpression,
  ts.isClassDeclaration,
  ts.isClassExpression,
  ts.isMethodDeclaration,
  ts.isPropertyDeclaration,
  ts.isPropertyAssignment,
  ts.isShorthandPropertyAssignment,
  ts.isGetAccessorDeclaration,
  ts.isSetAccessorDeclaration,
  ts.isEnumDeclaration,
  ts.isEnumMember,
  ts.isModuleDeclaration,
  ts.isBindingElement,
  ts.isTypeParameterDeclaration,
];

export function isStaticMemberObject(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) {
    return parent.expression === node;
  }
  return (
    ts.isElementAccessExpression(parent) &&
    parent.expression === node &&
    ts.isStringLiteralLike(parent.argumentExpression)
  );
}

export function isDirectCallee(node: ts.Node): boolean {
  return ts.isCallExpression(node.parent) && node.parent.expression === node;
}

export function isMemberName(node: ts.Identifier): boolean {
  return (
    ts.isPropertyAccessExpression(node.parent) && node.parent.name === node
  );
}

function assignedVariable(node: ts.Node): ts.Identifier | undefined {
  const parent = node.parent;
  if (
    parent !== undefined &&
    ts.isVariableDeclaration(parent) &&
    ts.isIdentifier(parent.name)
  ) {
    return parent.name;
  }
  return undefined;
}

type Enclosing = {
  name: string;
  declarationName: ts.Node | undefined;
};

export function enclosingOf(node: ts.Node): Enclosing {
  let variable: ts.Identifier | undefined;
  for (
    let current = node.parent;
    current !== undefined;
    current = current.parent
  ) {
    const assigned = assignedVariable(current);
    const name = functionName(current, assigned?.text ?? null);
    if (name !== null) {
      return { name, declarationName: assigned ?? ownName(current) };
    }
    if (ts.isVariableDeclaration(current) && ts.isIdentifier(current.name)) {
      variable = current.name;
    }
  }
  return variable === undefined
    ? { name: MODULE_SCOPE, declarationName: undefined }
    : { name: variable.text, declarationName: variable };
}

function ownName(node: ts.Node): ts.Node | undefined {
  if (
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isFunctionExpression(node)
  ) {
    return node.name;
  }
  return undefined;
}

export function withoutCasts(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}
