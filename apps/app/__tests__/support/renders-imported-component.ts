import ts from "typescript6";

export function rendersImportedComponent(
  code: string,
  moduleSpecifier: string,
  exportName: string
): boolean {
  return renderedPositionOf(code, moduleSpecifier, exportName) !== undefined;
}

export function renderedPositionOf(
  code: string,
  moduleSpecifier: string,
  exportName: string
): number | undefined {
  const source = ts.createSourceFile(
    "layout.tsx",
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const locals = localNamesFor(source, moduleSpecifier, exportName);
  let earliest: number | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const tag = node.tagName.getText(source);
      if (locals.has(tag)) {
        const start = node.getStart(source);
        if (earliest === undefined || start < earliest) {
          earliest = start;
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  return earliest;
}

export function localNamesFor(
  source: ts.SourceFile,
  moduleSpecifier: string,
  exportName: string
): Set<string> {
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (
      !(
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier)
      ) ||
      statement.moduleSpecifier.text !== moduleSpecifier
    ) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    if (!(bindings && ts.isNamedImports(bindings))) {
      continue;
    }
    for (const element of bindings.elements) {
      const imported = element.propertyName?.text ?? element.name.text;
      if (imported === exportName) {
        names.add(element.name.text);
      }
    }
  }
  return names;
}
