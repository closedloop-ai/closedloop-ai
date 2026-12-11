import { readFileSync } from "node:fs";
import ts from "typescript6";

export function parseTypeScriptFile(filePath: string): ts.SourceFile {
  return ts.createSourceFile(
    filePath,
    readFileSync(filePath, "utf8"),
    ts.ScriptTarget.Latest,
    false
  );
}

export function forEachNode(
  root: ts.Node,
  visit: (node: ts.Node) => void
): void {
  const walk = (node: ts.Node): void => {
    visit(node);
    ts.forEachChild(node, walk);
  };
  walk(root);
}

export function propertyInitializer(
  root: ts.Node,
  name: string
): ts.Expression | undefined {
  let initializer: ts.Expression | undefined;
  forEachNode(root, (node) => {
    if (
      initializer === undefined &&
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name
    ) {
      initializer = node.initializer;
    }
  });
  return initializer;
}

export function propertyAccessPair(
  node: ts.Node
): { receiver: string; member: string } | undefined {
  if (
    !(ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression))
  ) {
    return undefined;
  }
  return { receiver: node.expression.text, member: node.name.text };
}
