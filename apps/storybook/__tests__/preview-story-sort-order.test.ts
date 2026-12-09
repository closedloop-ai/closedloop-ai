import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript6";
import { describe, expect, it } from "vitest";
import { buildStorySortOrder } from "../story-group-order";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const PREVIEW_PATH = path.join(REPO_ROOT, ".storybook/preview.tsx");

type OrderNode = string | readonly OrderNode[];

function evaluateOrderLiteral(node: ts.Expression): OrderNode {
  if (ts.isStringLiteralLike(node)) {
    return node.text;
  }
  if (ts.isArrayLiteralExpression(node)) {
    return node.elements.map(evaluateOrderLiteral);
  }
  throw new Error(
    `Unexpected node kind ${ts.SyntaxKind[node.kind]} in storySort.order — this evaluator only understands string and array literals.`
  );
}

function findOrderLiteral(source: ts.SourceFile): ts.Expression {
  let found: ts.Expression | undefined;

  const visit = (node: ts.Node) => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "order" &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      if (found) {
        throw new Error(
          "Multiple `order:` array-literal properties found in preview.tsx — this test assumed exactly one."
        );
      }
      found = node.initializer;
    }
    node.forEachChild(visit);
  };
  visit(source);

  if (!found) {
    throw new Error("No `order:` array-literal property found in preview.tsx");
  }
  return found;
}

describe("preview.tsx's inlined storySort.order", () => {
  it("matches buildStorySortOrder()'s live output", () => {
    const source = ts.createSourceFile(
      PREVIEW_PATH,
      readFileSync(PREVIEW_PATH, "utf8"),
      ts.ScriptTarget.Latest,
      true
    );

    const inlined = evaluateOrderLiteral(findOrderLiteral(source));

    expect(inlined).toEqual(buildStorySortOrder());
  });
});
