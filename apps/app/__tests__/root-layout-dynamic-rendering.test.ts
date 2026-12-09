import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript6";
import { describe, expect, it } from "vitest";

const LAYOUT_PATH = path.join(process.cwd(), "app", "layout.tsx");
const SEGMENT_CONFIG_NAME = "dynamic";
const FORCE_DYNAMIC = "force-dynamic";
const NONCE_HEADER = "x-nonce";

const layoutSource = readFileSync(LAYOUT_PATH, "utf8");

describe("root layout dynamic-rendering invariant (ISS-8950)", () => {
  it("declares force-dynamic, so no route beneath it can be prerendered", () => {
    expect(exportedStringConst(layoutSource, SEGMENT_CONFIG_NAME)).toBe(
      FORCE_DYNAMIC
    );
  });

  it("reads the nonce off the x-nonce request header", () => {
    expect(headerNamesRead(layoutSource)).toContain(NONCE_HEADER);
  });
});

describe("the segment-config reader itself", () => {
  it("returns the declared value rather than the expected one", () => {
    expect(
      exportedStringConst('export const dynamic = "auto";', "dynamic")
    ).toBe("auto");
  });

  it("ignores a same-named const that is not exported", () => {
    expect(
      exportedStringConst('const dynamic = "force-dynamic";', "dynamic")
    ).toBeUndefined();
  });

  it("returns undefined when the export is absent", () => {
    expect(exportedStringConst("export const other = 1;", "dynamic")).toBe(
      undefined
    );
  });
});

describe("the header reader itself", () => {
  it("finds a name read off an awaited headers() call", () => {
    expect(headerNamesRead('(await headers()).get("x-nonce");')).toContain(
      NONCE_HEADER
    );
  });

  it("does not report a name that only appears in prose or an assignment", () => {
    expect(headerNamesRead('// x-nonce\nconst v = "x-nonce";')).not.toContain(
      NONCE_HEADER
    );
  });

  it("does not report a name read off a different store", () => {
    expect(headerNamesRead('(await cookies()).get("x-nonce");')).not.toContain(
      NONCE_HEADER
    );
    expect(
      headerNamesRead('new URLSearchParams().get("x-nonce");')
    ).not.toContain(NONCE_HEADER);
  });
});

function parse(code: string): ts.SourceFile {
  return ts.createSourceFile(
    "layout.tsx",
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
}

function exportedStringConst(code: string, name: string): string | undefined {
  for (const statement of parse(code).statements) {
    if (!(ts.isVariableStatement(statement) && isExported(statement))) {
      continue;
    }
    const value = stringInitializerOf(statement.declarationList, name);
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

function isExported(statement: ts.VariableStatement): boolean {
  return (
    statement.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
    ) === true
  );
}

function stringInitializerOf(
  declarations: ts.VariableDeclarationList,
  name: string
): string | undefined {
  for (const declaration of declarations.declarations) {
    const initializer = declaration.initializer;
    if (
      ts.isIdentifier(declaration.name) &&
      declaration.name.text === name &&
      initializer &&
      ts.isStringLiteral(initializer)
    ) {
      return initializer.text;
    }
  }
  return undefined;
}

function headerNamesRead(code: string): string[] {
  const source = parse(code);
  const names: string[] = [];
  const visit = (node: ts.Node) => {
    const name = headerNameReadBy(node);
    if (name !== undefined) {
      names.push(name);
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  return names;
}

function headerNameReadBy(node: ts.Node): string | undefined {
  if (!(ts.isCallExpression(node) && node.arguments.length === 1)) {
    return undefined;
  }
  const callee = node.expression;
  const argument = node.arguments[0];
  if (
    !(
      ts.isPropertyAccessExpression(callee) &&
      callee.name.text === "get" &&
      argument &&
      ts.isStringLiteral(argument) &&
      readsFromHeaders(callee.expression)
    )
  ) {
    return undefined;
  }
  return argument.text;
}

function readsFromHeaders(expression: ts.Expression): boolean {
  let current: ts.Node = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAwaitExpression(current)
  ) {
    current = current.expression;
  }
  return (
    ts.isCallExpression(current) &&
    ts.isIdentifier(current.expression) &&
    current.expression.text === "headers"
  );
}
