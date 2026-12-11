import { readFileSync } from "node:fs";
import type { Node } from "typescript6";
import {
  createSourceFile,
  forEachChild,
  isIdentifier,
  isPropertyAssignment,
  ScriptKind,
  ScriptTarget,
} from "typescript6";

export function appHostAccessor(name: string): Node | undefined {
  return mainModuleAccessor("app.ts", name);
}

export function mainModuleAccessor(
  relativePath: string,
  name: string
): Node | undefined {
  const path = new URL(`../src/main/${relativePath}`, import.meta.url);
  const source = createSourceFile(
    relativePath,
    readFileSync(path, "utf-8"),
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );

  let found: Node | undefined;
  const visit = (node: Node): void => {
    if (
      !found &&
      isPropertyAssignment(node) &&
      isIdentifier(node.name) &&
      node.name.text === name
    ) {
      found = node.initializer;
    }
    forEachChild(node, visit);
  };
  forEachChild(source, visit);
  return found;
}
