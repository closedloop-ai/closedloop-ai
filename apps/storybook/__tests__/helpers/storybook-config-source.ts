import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript6";
import {
  storybookDir,
  storybookMainPath,
  storyConfigPatterns,
} from "../../scripts/story-globs.mjs";

export const STORYBOOK_DIR: string = storybookDir;
export const STORYBOOK_MAIN_PATH: string = storybookMainPath;

export function storybookStoryPatterns(
  mainPath: string = STORYBOOK_MAIN_PATH
): string[] {
  return storyConfigPatterns(mainPath);
}

export function visitSource(
  filePath: string,
  visitor: (node: ts.Node) => void
): void {
  const source = ts.createSourceFile(
    filePath,
    readFileSync(filePath, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  const visit = (node: ts.Node): void => {
    visitor(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
}

export function storybookConfigReadPaths(
  mainPath: string = STORYBOOK_MAIN_PATH
): string[] {
  const configDir = path.dirname(mainPath);
  const repoRoot = path.resolve(configDir, "../../..");
  const paths: string[] = [];
  visitSource(mainPath, (node) => {
    if (isRepoRootJoin(node)) {
      const parts = node.arguments.slice(1).filter(ts.isStringLiteral);
      if (parts.length !== node.arguments.length - 1) {
        throw new Error(
          `cannot resolve \`${node.getText()}\` in ${mainPath} — the hash-coverage check cannot be verified`
        );
      }
      paths.push(path.join(repoRoot, ...parts.map((part) => part.text)));
    }
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "staticDirs" &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      for (const element of node.initializer.elements) {
        paths.push(path.resolve(configDir, staticDirSource(element, mainPath)));
      }
    }
  });
  return paths;
}

function isRepoRootJoin(node: ts.Node): node is ts.CallExpression {
  if (!(ts.isCallExpression(node) && ts.isIdentifier(node.expression))) {
    return false;
  }
  const [first] = node.arguments;
  return (
    node.expression.text === "join" &&
    first !== undefined &&
    ts.isIdentifier(first) &&
    first.text === "repoRoot"
  );
}

function staticDirSource(element: ts.Expression, mainPath: string): string {
  if (ts.isStringLiteral(element)) {
    return element.text;
  }
  if (ts.isObjectLiteralExpression(element)) {
    for (const property of element.properties) {
      if (
        ts.isPropertyAssignment(property) &&
        ts.isIdentifier(property.name) &&
        property.name.text === "from" &&
        ts.isStringLiteral(property.initializer)
      ) {
        return property.initializer.text;
      }
    }
  }
  throw new Error(
    `cannot resolve a \`staticDirs\` entry \`${element.getText()}\` in ${mainPath} — the hash-coverage check cannot be verified`
  );
}
