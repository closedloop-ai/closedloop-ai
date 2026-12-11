// gardener-support: test and story data, not shipped

import { readFileSync } from "node:fs";
import ts from "typescript6";

export type SourceImport = {
  specifier: string;

  computed: boolean;

  names: string[];
};

export function parseSourceFileAt(absolutePath: string): ts.SourceFile {
  const scriptKind = absolutePath.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : ts.ScriptKind.TS;
  return ts.createSourceFile(
    absolutePath,
    readFileSync(absolutePath, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    scriptKind
  );
}

export function importsOf(sourceFile: ts.SourceFile): SourceImport[] {
  return collectPreOrder(sourceFile, (node) => {
    const specifier = moduleSpecifierOf(node, sourceFile);
    return specifier === undefined
      ? undefined
      : { ...specifier, names: importedNamesOf(node) };
  });
}

export function identifierNamesIn(sourceFile: ts.SourceFile): string[] {
  return collectPreOrder(sourceFile, (node) =>
    ts.isIdentifier(node) ? node.text : undefined
  );
}

export function stringLiteralsIn(sourceFile: ts.SourceFile): string[] {
  return collectPreOrder(sourceFile, (node) =>
    isTextLiteral(node) ? node.text : undefined
  );
}

function moduleSpecifierOf(
  node: ts.Node,
  sourceFile: ts.SourceFile
): ModuleSpecifier | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier === undefined
      ? undefined
      : specifierOf(node.moduleSpecifier, sourceFile);
  }
  if (isModuleLoadCall(node)) {
    return specifierOf(node.arguments[0] ?? node.expression, sourceFile);
  }
  return undefined;
}

function isModuleLoadCall(node: ts.Node): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) {
    return false;
  }
  return (
    node.expression.kind === ts.SyntaxKind.ImportKeyword ||
    (ts.isIdentifier(node.expression) && node.expression.text === "require")
  );
}

function literalTextOf(node: ts.Node | undefined): string | undefined {
  if (node !== undefined && ts.isStringLiteralLike(node)) {
    return node.text;
  }
  return undefined;
}

function importedNamesOf(node: ts.Node): string[] {
  if (!ts.isImportDeclaration(node)) {
    return [];
  }
  const clause = node.importClause;
  if (clause === undefined) {
    return [];
  }
  const names = clause.name === undefined ? [] : [clause.name.text];
  const bindings = clause.namedBindings;
  if (bindings === undefined) {
    return names;
  }
  if (ts.isNamespaceImport(bindings)) {
    names.push(bindings.name.text);
    return names;
  }
  names.push(
    ...bindings.elements.map(
      (element) => (element.propertyName ?? element.name).text
    )
  );
  return names;
}

function isTextLiteral(node: ts.Node): node is ts.LiteralLikeNode {
  return (
    ts.isStringLiteralLike(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddle(node) ||
    ts.isTemplateTail(node)
  );
}

function collectPreOrder<T>(
  sourceFile: ts.SourceFile,
  pick: (node: ts.Node) => T | undefined
): T[] {
  const collected: T[] = [];
  const visit = (node: ts.Node): void => {
    const picked = pick(node);
    if (picked !== undefined) {
      collected.push(picked);
    }
    node.forEachChild(visit);
  };
  visit(sourceFile);
  return collected;
}

type ModuleSpecifier = Omit<SourceImport, "names">;

function specifierOf(
  node: ts.Node,
  sourceFile: ts.SourceFile
): ModuleSpecifier {
  const literal = literalTextOf(node);
  return literal === undefined
    ? { computed: true, specifier: node.getText(sourceFile) }
    : { computed: false, specifier: literal };
}

function memberNameOf(node: ts.Node): ts.Node | undefined {
  if (ts.isPropertyAccessExpression(node)) {
    return node.name;
  }
  if (ts.isQualifiedName(node)) {
    return node.right;
  }
  if (ts.isJsxAttribute(node)) {
    return node.name;
  }
  if (
    ts.isPropertyAssignment(node) ||
    ts.isPropertySignature(node) ||
    ts.isPropertyDeclaration(node) ||
    ts.isMethodSignature(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isEnumMember(node)
  ) {
    return ts.isComputedPropertyName(node.name) ? undefined : node.name;
  }
  return undefined;
}

/**
 * Every REFERENCE the file makes to one of `globals`, as names in source
 * order, for "this module must not touch global X" guards (ISS-10191).
 *
 * Two kinds of mention are not references and are dropped:
 * - a member NAME: the right-hand side of a property access, a property or
 *   method name in an object literal, type literal, interface, or enum, and a
 *   JSX attribute name. `metadata.process` and `{ process: string }` never
 *   name the Node global (whitlockk, PR #7206); `process.env` still reports
 *   `process`, because there the identifier IS the reference.
 * - a SHADOWED name: one resolving to a binding the file itself declares — a
 *   variable, parameter, function, class, or type — that stands in for the
 *   global rather than copying it.
 *
 * Three bindings are not shadows and stay reported: an import (a module
 * coupling, so dropping it would let `import { ipcRenderer }` past a guard),
 * an ambient `declare` (it describes the real global), and a copy of a
 * same-named member (`const process = globalThis.process`,
 * `const { process } = globalThis`), which still reads the global.
 *
 * Scope comes from the compiler's binder over this one file (`noLib`, no
 * module resolution), so a real global is simply an unresolved name. The
 * binder only runs when one of `globals` is mentioned at all.
 */
export function unshadowedReferencesTo(
  sourceFile: ts.SourceFile,
  globals: ReadonlySet<string>
): string[] {
  const candidates = referenceIdentifiersIn(sourceFile).filter((identifier) =>
    globals.has(identifier.text)
  );
  if (candidates.length === 0) {
    return [];
  }
  const checker = singleFileChecker(sourceFile);
  return candidates
    .filter((identifier) => !isShadowed(checker, identifier, sourceFile))
    .map((identifier) => identifier.text);
}

/** Every identifier in a reference position: all but member names. */
function referenceIdentifiersIn(sourceFile: ts.SourceFile): ts.Identifier[] {
  const identifiers: ts.Identifier[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      identifiers.push(node);
      return;
    }
    const memberName = memberNameOf(node);
    node.forEachChild((child) => {
      if (child !== memberName) {
        visit(child);
      }
    });
  };
  visit(sourceFile);
  return identifiers;
}

/**
 * A type checker over `sourceFile` alone. With `noLib` and `noResolve` the
 * root is the only file the program asks for, so the host serves it for any
 * name rather than depending on how the compiler normalizes the path.
 */
function singleFileChecker(sourceFile: ts.SourceFile): ts.TypeChecker {
  const options: ts.CompilerOptions = {
    noLib: true,
    noResolve: true,
    target: ts.ScriptTarget.Latest,
    jsx: ts.JsxEmit.Preserve,
  };
  const host: ts.CompilerHost = {
    fileExists: () => true,
    getCanonicalFileName: (fileName) => fileName,
    getCurrentDirectory: () => "",
    getDefaultLibFileName: () => "lib.d.ts",
    getNewLine: () => "\n",
    getSourceFile: () => sourceFile,
    readFile: () => undefined,
    useCaseSensitiveFileNames: () => true,
    writeFile: () => undefined,
  };
  return ts
    .createProgram([sourceFile.fileName], options, host)
    .getTypeChecker();
}

function isShadowed(
  checker: ts.TypeChecker,
  identifier: ts.Identifier,
  sourceFile: ts.SourceFile
): boolean {
  return (valueSymbolOf(checker, identifier)?.declarations ?? []).some(
    (declaration) =>
      declaration.getSourceFile() === sourceFile &&
      !isImportBinding(declaration) &&
      !isAmbient(declaration) &&
      !copiesSameNamedMember(declaration)
  );
}

/**
 * A shorthand property and an export specifier carry their own symbol, so
 * each is followed to the value it reads.
 */
function valueSymbolOf(
  checker: ts.TypeChecker,
  identifier: ts.Identifier
): ts.Symbol | undefined {
  const parent = identifier.parent;
  if (ts.isShorthandPropertyAssignment(parent) && parent.name === identifier) {
    return checker.getShorthandAssignmentValueSymbol(parent);
  }
  if (ts.isExportSpecifier(parent)) {
    return checker.getExportSpecifierLocalTargetSymbol(parent);
  }
  return checker.getSymbolAtLocation(identifier);
}

function isImportBinding(declaration: ts.Declaration): boolean {
  return (
    ts.isImportSpecifier(declaration) ||
    ts.isImportClause(declaration) ||
    ts.isNamespaceImport(declaration) ||
    ts.isImportEqualsDeclaration(declaration)
  );
}

/** True inside a `declare` statement or a `declare global` block. */
function isAmbient(declaration: ts.Node): boolean {
  for (let node: ts.Node | undefined = declaration; node; node = node.parent) {
    const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : [];
    if (
      modifiers?.some(
        (modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * `const process = globalThis.process` and `const { process } = globalThis`
 * bind a COPY of a member with the binding's own name — the global itself, in
 * every case a guard cares about.
 */
function copiesSameNamedMember(declaration: ts.Declaration): boolean {
  if (ts.isBindingElement(declaration)) {
    const key = declaration.propertyName ?? declaration.name;
    return (
      ts.isObjectBindingPattern(declaration.parent) &&
      ts.isIdentifier(key) &&
      ts.isIdentifier(declaration.name) &&
      key.text === declaration.name.text
    );
  }
  if (
    !(
      ts.isVariableDeclaration(declaration) &&
      ts.isIdentifier(declaration.name) &&
      declaration.initializer
    )
  ) {
    return false;
  }
  const source = unwrapped(declaration.initializer);
  const member = ts.isPropertyAccessExpression(source)
    ? source.name.text
    : literalTextOf(
        ts.isElementAccessExpression(source)
          ? source.argumentExpression
          : undefined
      );
  return member === declaration.name.text;
}

/** `(x)`, `x as T`, `x satisfies T`, `<T>x`, and `x!` all evaluate to `x`. */
function unwrapped(expression: ts.Expression): ts.Expression {
  let inner = expression;
  while (
    ts.isParenthesizedExpression(inner) ||
    ts.isAsExpression(inner) ||
    ts.isSatisfiesExpression(inner) ||
    ts.isTypeAssertionExpression(inner) ||
    ts.isNonNullExpression(inner)
  ) {
    inner = inner.expression;
  }
  return inner;
}
