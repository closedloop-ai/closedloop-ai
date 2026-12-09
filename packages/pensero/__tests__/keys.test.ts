import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript6";
import { describe, expect, it } from "vitest";

const SECRET_LIKE_RE = /(?:tk|sk)_[A-Za-z0-9]{20,}/;

function collectStringLiteralValues(sourcePath: string): string[] {
  const sourceText = readFileSync(sourcePath, "utf8");
  const sourceFile = ts.createSourceFile(
    sourcePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true
  );
  const values: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      values.push(node.text);
    } else if (ts.isTemplateExpression(node)) {
      values.push(node.head.text);
      for (const span of node.templateSpans) {
        values.push(span.literal.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return values;
}

describe("no committed secret", () => {
  it("does not hardcode a Pensero tk_/sk_ token literal in keys.ts", () => {
    const sourcePath = fileURLToPath(new URL("../keys.ts", import.meta.url));
    const literals = collectStringLiteralValues(sourcePath);
    const offending = literals.filter((value) => SECRET_LIKE_RE.test(value));
    expect(offending).toEqual([]);
  });
});
