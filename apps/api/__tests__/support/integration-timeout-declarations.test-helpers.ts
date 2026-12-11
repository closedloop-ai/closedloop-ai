import ts from "typescript6";

const NUMERIC_SEPARATOR_PATTERN = /_/g;

const TIMEOUT_ARGUMENT_INDEX_BY_CALLEE: ReadonlyMap<string, number> = new Map([
  ["it", 2],
  ["test", 2],
  ["beforeAll", 1],
  ["afterAll", 1],
  ["beforeEach", 1],
  ["afterEach", 1],
]);
const HOOK_CALLEE_NAMES = new Set([
  "beforeAll",
  "afterAll",
  "beforeEach",
  "afterEach",
]);
const TIMEOUT_PROPERTY_NAMES = new Set([
  "maxWait",
  "timeout",
  "testTimeout",
  "hookTimeout",
]);
export const OBJECT_PHASE_PREFIX = "object:";

export type DeclaredTimeout = {
  file: string;
  kind: "either" | "hook" | "test";
  milliseconds: number;
  phase: string | null;
};

function numericLiteralValue(node: ts.Node): number | null {
  if (!ts.isNumericLiteral(node)) {
    return null;
  }
  const parsed = Number(node.text.replace(NUMERIC_SEPARATOR_PATTERN, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function numericConstants(sourceFile: ts.SourceFile): Map<string, number> {
  const declared = new Map<string, number | null>();
  const ambiguous = new Set<string>();
  const visit = (node: ts.Node): void => {
    const isConst =
      ts.isVariableDeclaration(node) &&
      ts.isVariableDeclarationList(node.parent) &&
      node.parent.getFirstToken()?.kind === ts.SyntaxKind.ConstKeyword;
    if (isConst && ts.isIdentifier(node.name)) {
      const value = node.initializer
        ? numericLiteralValue(node.initializer)
        : null;
      const name = node.name.text;
      if (declared.has(name) && declared.get(name) !== value) {
        ambiguous.add(name);
      }
      declared.set(name, value);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  const constants = new Map<string, number>();
  for (const [name, value] of declared) {
    if (value !== null && !ambiguous.has(name)) {
      constants.set(name, value);
    }
  }
  return constants;
}

function resolveNumeric(
  node: ts.Node,
  constants: Map<string, number>
): number | null {
  const literal = numericLiteralValue(node);
  if (literal !== null) {
    return literal;
  }
  if (ts.isIdentifier(node)) {
    return constants.get(node.text) ?? null;
  }
  return null;
}

function calleeName(expression: ts.Expression): string {
  if (ts.isIdentifier(expression)) {
    return expression.text;
  }
  if (ts.isPropertyAccessExpression(expression)) {
    return calleeName(expression.expression);
  }
  if (ts.isCallExpression(expression)) {
    return calleeName(expression.expression);
  }
  if (ts.isTaggedTemplateExpression(expression)) {
    return calleeName(expression.tag);
  }
  return "";
}

function propertyKeyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) {
    return name.text;
  }
  if (ts.isComputedPropertyName(name) && ts.isStringLiteral(name.expression)) {
    return name.expression.text;
  }
  return null;
}

type PhaseAttribution = Pick<DeclaredTimeout, "kind" | "phase">;

function enclosingPhase(node: ts.Node): PhaseAttribution {
  let child: ts.Node = node;
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (ts.isCallExpression(current)) {
      const callee = calleeName(current.expression);
      const isHook = HOOK_CALLEE_NAMES.has(callee);
      if (isHook || TIMEOUT_ARGUMENT_INDEX_BY_CALLEE.has(callee)) {
        const throughCallback =
          current.arguments.some((argument) => argument === child) &&
          ts.isFunctionLike(child);
        return {
          kind: isHook ? "hook" : "test",
          phase: throughCallback ? String(current.getStart()) : null,
        };
      }
    }
    child = current;
    current = current.parent;
  }
  return { kind: "either", phase: null };
}

function enclosingObjectLiteral(
  node: ts.Node
): ts.ObjectLiteralExpression | null {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (ts.isObjectLiteralExpression(current)) {
      return current;
    }
    current = current.parent;
  }
  return null;
}

function timeoutPropertyAttribution(
  name: string,
  node: ts.Node
): PhaseAttribution {
  if (name === "hookTimeout") {
    return { kind: "hook", phase: null };
  }
  if (name === "testTimeout") {
    return { kind: "test", phase: null };
  }
  const attribution = enclosingPhase(node);
  if (attribution.kind !== "either" || attribution.phase !== null) {
    return attribution;
  }
  const literal = enclosingObjectLiteral(node);
  return literal
    ? { kind: "either", phase: `${OBJECT_PHASE_PREFIX}${literal.getStart()}` }
    : attribution;
}

export function declaredTimeoutsIn(
  file: string,
  source: string
): { resolved: DeclaredTimeout[]; unresolved: string[] } {
  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true
  );
  const constants = numericConstants(sourceFile);
  const resolved: DeclaredTimeout[] = [];
  const unresolved: string[] = [];
  const record = (
    node: ts.Node,
    attribution: PhaseAttribution,
    value: number | null
  ): void => {
    if (value === null) {
      const { line } = sourceFile.getLineAndCharacterOfPosition(
        node.getStart()
      );
      unresolved.push(`${file}:${line + 1} — ${node.getText()}`);
      return;
    }
    resolved.push({ file, ...attribution, milliseconds: value });
  };
  const visit = (node: ts.Node): void => {
    const propertyKey = ts.isPropertyAssignment(node)
      ? propertyKeyName(node.name)
      : null;
    if (
      ts.isPropertyAssignment(node) &&
      propertyKey !== null &&
      TIMEOUT_PROPERTY_NAMES.has(propertyKey)
    ) {
      record(
        node.initializer,
        timeoutPropertyAttribution(propertyKey, node),
        resolveNumeric(node.initializer, constants)
      );
    }
    if (
      ts.isShorthandPropertyAssignment(node) &&
      TIMEOUT_PROPERTY_NAMES.has(node.name.text)
    ) {
      record(
        node,
        timeoutPropertyAttribution(node.name.text, node),
        resolveNumeric(node.name, constants)
      );
    }
    if (ts.isCallExpression(node)) {
      const callee = calleeName(node.expression);
      const index = TIMEOUT_ARGUMENT_INDEX_BY_CALLEE.get(callee);
      const trailing =
        index === undefined ? undefined : node.arguments.at(index);
      const options = node.arguments.at(1);
      const declaresOptions =
        options !== undefined && ts.isObjectLiteralExpression(options);
      if (
        trailing &&
        !declaresOptions &&
        !ts.isObjectLiteralExpression(trailing)
      ) {
        record(
          trailing,
          {
            kind: HOOK_CALLEE_NAMES.has(callee) ? "hook" : "test",
            phase: null,
          },
          resolveNumeric(trailing, constants)
        );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { resolved, unresolved };
}

function boundForKind(
  kind: DeclaredTimeout["kind"],
  bounds: { hookTimeout: number; testTimeout: number }
): number {
  const byKind: Record<DeclaredTimeout["kind"], number> = {
    hook: bounds.hookTimeout,
    test: bounds.testTimeout,
    either: Math.min(bounds.hookTimeout, bounds.testTimeout),
  };
  return byKind[kind];
}

function totalledByPhase(declared: DeclaredTimeout[]): DeclaredTimeout[] {
  const byPhase = new Map<string, DeclaredTimeout>();
  const standalone: DeclaredTimeout[] = [];
  for (const entry of declared) {
    if (entry.phase === null) {
      standalone.push(entry);
      continue;
    }
    const key = `${entry.file}:${entry.phase}`;
    const running = byPhase.get(key);
    byPhase.set(
      key,
      running
        ? {
            ...running,
            milliseconds: running.milliseconds + entry.milliseconds,
          }
        : entry
    );
  }
  return [...standalone, ...byPhase.values()];
}

export function worstOverBoundByFile(
  declared: DeclaredTimeout[],
  bounds: { hookTimeout: number; testTimeout: number }
): Map<string, number> {
  const worst = new Map<string, number>();
  for (const entry of totalledByPhase(declared)) {
    if (entry.milliseconds >= boundForKind(entry.kind, bounds)) {
      worst.set(
        entry.file,
        Math.max(worst.get(entry.file) ?? 0, entry.milliseconds)
      );
    }
  }
  return worst;
}

const LOCAL_SPECIFIER_PATTERN = /^(?:\.{1,2}\/|@\/)/;

export function localImportSpecifiers(file: string, source: string): string[] {
  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true
  );
  const specifiers: string[] = [];
  for (const statement of sourceFile.statements) {
    const moduleSpecifier =
      ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)
        ? statement.moduleSpecifier
        : undefined;
    if (
      moduleSpecifier &&
      ts.isStringLiteral(moduleSpecifier) &&
      LOCAL_SPECIFIER_PATTERN.test(moduleSpecifier.text)
    ) {
      specifiers.push(moduleSpecifier.text);
    }
  }
  return specifiers;
}
