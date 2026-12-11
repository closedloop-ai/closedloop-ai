import path from "node:path";
import ts from "typescript6";
import { parseTypeScriptFile } from "./ts-ast.js";

export const MAIN_VITE_CONFIG = "vite.main.config.ts";
export const WORKSPACE_INLINE_BINDING = "WORKSPACE_INLINE";

export function workspaceInlinePackages(desktopRoot: string): string[] {
  const config = parseTypeScriptFile(path.join(desktopRoot, MAIN_VITE_CONFIG));
  for (const statement of config.statements) {
    if (!ts.isVariableStatement(statement)) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      if (
        ts.isIdentifier(declaration.name) &&
        declaration.name.text === WORKSPACE_INLINE_BINDING &&
        declaration.initializer &&
        ts.isArrayLiteralExpression(declaration.initializer)
      ) {
        return declaration.initializer.elements
          .filter((element) => ts.isStringLiteralLike(element))
          .map((element) => element.text);
      }
    }
  }
  return [];
}
