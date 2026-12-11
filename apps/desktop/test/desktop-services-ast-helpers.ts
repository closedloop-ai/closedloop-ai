import { readFileSync } from "node:fs";
import type {
  CallExpression,
  Node,
  ObjectLiteralExpression,
  SourceFile,
} from "typescript6";
import {
  createSourceFile,
  forEachChild,
  isArrowFunction,
  isCallExpression,
  isFunctionDeclaration,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  ScriptKind,
  ScriptTarget,
} from "typescript6";

const DESKTOP_SERVICES_PATH = new URL(
  "../src/main/composition/desktop-services.ts",
  import.meta.url
);

export function desktopServicesSource(): SourceFile {
  return createSourceFile(
    "desktop-services.ts",
    readFileSync(DESKTOP_SERVICES_PATH, "utf-8"),
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
}

export function calleeArgument(
  callee: string
): ObjectLiteralExpression | undefined {
  let found: ObjectLiteralExpression | undefined;
  const visit = (node: Node): void => {
    if (
      !found &&
      isCallExpression(node) &&
      isIdentifier(node.expression) &&
      node.expression.text === callee &&
      node.arguments.length > 0
    ) {
      found = objectLiteralArgument(node.arguments[0]);
    }
    forEachChild(node, visit);
  };
  forEachChild(desktopServicesSource(), visit);
  return found;
}

export function calleeCall(callee: string): CallExpression | undefined {
  let found: CallExpression | undefined;
  const visit = (node: Node): void => {
    if (
      !found &&
      isCallExpression(node) &&
      isIdentifier(node.expression) &&
      node.expression.text === callee
    ) {
      found = node;
    }
    forEachChild(node, visit);
  };
  forEachChild(desktopServicesSource(), visit);
  return found;
}

export function memberCalleeArgument(
  object: string,
  method: string
): ObjectLiteralExpression | undefined {
  let found: ObjectLiteralExpression | undefined;
  const visit = (node: Node): void => {
    if (
      !found &&
      isCallExpression(node) &&
      isPropertyAccessExpression(node.expression) &&
      isIdentifier(node.expression.expression) &&
      node.expression.expression.text === object &&
      node.expression.name.text === method &&
      node.arguments.length > 0
    ) {
      found = objectLiteralArgument(node.arguments[0]);
    }
    forEachChild(node, visit);
  };
  forEachChild(desktopServicesSource(), visit);
  return found;
}

export function propertyInitializer(
  literal: ObjectLiteralExpression,
  name: string
): Node | undefined {
  for (const property of literal.properties) {
    if (
      isPropertyAssignment(property) &&
      isIdentifier(property.name) &&
      property.name.text === name
    ) {
      return property.initializer;
    }
  }
  return undefined;
}

export function propertyInitializerText(
  literal: ObjectLiteralExpression,
  name: string
): string | undefined {
  return propertyInitializer(literal, name)?.getText();
}

function objectLiteralArgument(
  argument: Node
): ObjectLiteralExpression | undefined {
  if (isObjectLiteralExpression(argument)) {
    return argument;
  }
  if (isArrowFunction(argument) && isParenthesizedExpression(argument.body)) {
    return isObjectLiteralExpression(argument.body.expression)
      ? argument.body.expression
      : undefined;
  }
  return undefined;
}

export type InitializerCall = {
  readonly deferred: boolean;
  readonly callee: string;
  readonly argumentNames: readonly string[];
};

export function initializerCall(
  initializer: Node
): InitializerCall | undefined {
  const deferred = isArrowFunction(initializer);
  const call = deferred ? initializer.body : initializer;
  if (!isCallExpression(call)) {
    return undefined;
  }
  const callee = ownName(call.expression);
  if (!callee) {
    return undefined;
  }
  const argumentNames: string[] = [];
  for (const argument of call.arguments) {
    const name = ownName(argument);
    if (name) {
      argumentNames.push(name);
    }
  }
  return { deferred, callee, argumentNames };
}

function ownName(node: Node): string | undefined {
  if (isIdentifier(node)) {
    return node.text;
  }
  if (isPropertyAccessExpression(node)) {
    return node.name.text;
  }
  return undefined;
}

export function functionReturnCall(name: string): CallExpression | undefined {
  for (const statement of desktopServicesSource().statements) {
    if (isFunctionDeclaration(statement) && statement.name?.text === name) {
      const [only] = statement.body?.statements ?? [];
      return only && isReturnStatement(only) && only.expression
        ? asCall(only.expression)
        : undefined;
    }
  }
  return undefined;
}

function asCall(node: Node): CallExpression | undefined {
  return isCallExpression(node) ? node : undefined;
}

export function callReceiver(initializer: Node): string | undefined {
  const call = isArrowFunction(initializer) ? initializer.body : initializer;
  if (
    isCallExpression(call) &&
    isPropertyAccessExpression(call.expression) &&
    isIdentifier(call.expression.expression)
  ) {
    return call.expression.expression.text;
  }
  return undefined;
}

export function constructorArgument(
  className: string
): ObjectLiteralExpression | undefined {
  let found: ObjectLiteralExpression | undefined;
  const visit = (node: Node): void => {
    if (
      !found &&
      isNewExpression(node) &&
      isIdentifier(node.expression) &&
      node.expression.text === className &&
      node.arguments &&
      node.arguments.length > 0
    ) {
      found = objectLiteralArgument(node.arguments[0]);
    }
    forEachChild(node, visit);
  };
  forEachChild(desktopServicesSource(), visit);
  return found;
}
