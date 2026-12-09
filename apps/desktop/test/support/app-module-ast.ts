import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  CallExpression,
  Identifier,
  MethodDeclaration,
  Node,
  ObjectLiteralExpression,
  SourceFile,
  Statement,
} from "typescript6";
import {
  createSourceFile,
  forEachChild,
  isArrowFunction,
  isAwaitExpression,
  isBlock,
  isCallExpression,
  isCaseClause,
  isDefaultClause,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isParameter,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSourceFile,
  isVariableDeclaration,
  isVariableStatement,
  ScriptKind,
  ScriptTarget,
  SyntaxKind,
} from "typescript6";

const supportDir = path.dirname(fileURLToPath(import.meta.url));
const appModulePath = path.resolve(supportDir, "../../src/main/app.ts");
const syncLaneDepsModulePath = path.resolve(
  supportDir,
  "../../src/main/agent-sync/desktop-sync-lane-deps.ts"
);

const NO_BOUNDED_SLOTS: readonly BoundedSlot[] = [];

export function parseAppModule(): SourceFile {
  return parseModuleSource(readFileSync(appModulePath, "utf8"), appModulePath);
}

export function parseModuleSource(
  source: string,
  fileName = appModulePath
): SourceFile {
  return createSourceFile(
    fileName,
    source,
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
}

export function findMethod(
  methodName: string,
  sourceFile: SourceFile = parseAppModule()
): MethodDeclaration {
  let found: MethodDeclaration | null = null;
  const visit = (node: Node): void => {
    if (found) {
      return;
    }
    if (
      isMethodDeclaration(node) &&
      node.name.getText(sourceFile) === methodName
    ) {
      found = node;
      return;
    }
    forEachChild(node, visit);
  };
  forEachChild(sourceFile, visit);
  if (!found) {
    throw new Error(`DesktopApplication.${methodName} not found in app.ts`);
  }
  return found;
}

export function calleeName(
  node: CallExpression,
  sourceFile: SourceFile
): string {
  const callee = node.expression;
  return isPropertyAccessExpression(callee)
    ? callee.name.getText(sourceFile)
    : callee.getText(sourceFile);
}

export function callsInside(methodName: string): string[] {
  const sourceFile = parseAppModule();
  const method = findMethod(methodName, sourceFile);
  const names: string[] = [];
  const visit = (node: Node): void => {
    if (isCallExpression(node)) {
      names.push(calleeName(node, sourceFile));
    }
    forEachChild(node, visit);
  };
  forEachChild(method, visit);
  return names;
}

export function callSitesOf(
  name: string,
  sourceFile: SourceFile
): CallExpression[] {
  const sites: CallExpression[] = [];
  const visit = (node: Node): void => {
    if (isCallExpression(node) && calleeName(node, sourceFile) === name) {
      sites.push(node);
    }
    forEachChild(node, visit);
  };
  forEachChild(sourceFile, visit);
  return sites;
}

export function usageSitesOf(name: string, sourceFile: SourceFile): Node[] {
  const sites: Node[] = [];
  const visit = (node: Node): void => {
    if (isIdentifier(node) && node.text === name && isReferenceUse(node)) {
      sites.push(node);
    }
    forEachChild(node, visit);
  };
  forEachChild(sourceFile, visit);
  return sites;
}

function isReferenceUse(id: Node): boolean {
  const parent = id.parent;
  if (!parent) {
    return false;
  }
  if (
    (isVariableDeclaration(parent) ||
      isParameter(parent) ||
      isMethodDeclaration(parent) ||
      isFunctionDeclaration(parent)) &&
    parent.name === id
  ) {
    return false;
  }
  if (isPropertyAssignment(parent) && parent.name === id) {
    return false;
  }
  if (isPropertyAccessExpression(parent) && parent.name === id) {
    return parent.expression.kind === SyntaxKind.ThisKeyword;
  }
  return true;
}

export type BoundedSlot = {
  wrapper: string;
  argumentIndex: number;
  property?: string;
};

export function isInBoundedSlot(
  node: Node,
  slots: readonly BoundedSlot[],
  sourceFile: SourceFile
): boolean {
  let child: Node = node;
  let parent: Node | undefined = node.parent;
  let property: string | null = null;
  while (parent) {
    if (isPropertyAssignment(parent) && parent.initializer === child) {
      property = parent.name.getText(sourceFile);
    }
    if (isCallExpression(parent)) {
      const argumentIndex = (parent.arguments as readonly Node[]).indexOf(
        child
      );
      if (argumentIndex >= 0) {
        const wrapper = calleeName(parent, sourceFile);
        const matched = slots.some(
          (slot) =>
            slot.wrapper === wrapper &&
            slot.argumentIndex === argumentIndex &&
            (slot.property === undefined || slot.property === property)
        );
        if (matched) {
          return true;
        }
        property = null;
      }
    }
    child = parent;
    parent = parent.parent;
  }
  return false;
}

function watchedIdentifiersIn(
  node: Node,
  watched: ReadonlySet<string>,
  slots: readonly BoundedSlot[],
  sourceFile: SourceFile
): Identifier[] {
  const found: Identifier[] = [];
  const visit = (current: Node): void => {
    if (
      isIdentifier(current) &&
      watched.has(current.text) &&
      !isInBoundedSlot(current, slots, sourceFile)
    ) {
      found.push(current);
    }
    forEachChild(current, visit);
  };
  visit(node);
  return found;
}

export function waitsAround(
  node: Node,
  watched: ReadonlySet<string>,
  slots: readonly BoundedSlot[] = NO_BOUNDED_SLOTS,
  sourceFile: SourceFile = parseAppModule()
): string[] {
  const found: Identifier[] = [];
  let child: Node = node;
  let parent: Node | undefined = node.parent;
  while (parent) {
    const at: Node = parent;
    const deferring = deferringAncestorExpressions(at, child);
    found.push(
      ...(deferring === null
        ? precedingAwaitedWaits(at, child, watched, slots, sourceFile)
        : deferring.flatMap((expression) =>
            deferringIdentifiersIn(expression, at, watched, slots, sourceFile)
          ))
    );
    child = at;
    parent = at.parent;
  }
  return distinctNames(found);
}

function distinctNames(found: readonly Identifier[]): string[] {
  const seen = new Set<Identifier>();
  const names: string[] = [];
  for (const identifier of found) {
    if (!seen.has(identifier)) {
      seen.add(identifier);
      names.push(identifier.text);
    }
  }
  return names;
}

function deferringAncestorExpressions(
  parent: Node,
  child: Node
): Node[] | null {
  if (isAwaitExpression(parent)) {
    return [parent.expression];
  }
  if (isObjectLiteralExpression(parent)) {
    return deferringSiblingProperties(parent, child);
  }
  if (
    !(
      isCallExpression(parent) &&
      parent.arguments.some((argument) => argument === child)
    )
  ) {
    return null;
  }
  if (awaitedAncestorScans(parent)) {
    return [parent.expression];
  }
  return [
    parent.expression,
    ...(parent.arguments as readonly Node[]).filter(
      (argument) => argument !== child
    ),
  ];
}

function deferringSiblingProperties(
  parent: ObjectLiteralExpression,
  child: Node
): Node[] | null {
  const properties = parent.properties as readonly Node[];
  if (!properties.includes(child)) {
    return null;
  }
  const call = parent.parent;
  const handedToCall =
    call &&
    isCallExpression(call) &&
    (call.arguments as readonly Node[]).includes(parent);
  if (!handedToCall) {
    return null;
  }
  return properties.filter((property) => property !== child);
}

function awaitedAncestorScans(call: Node): boolean {
  let current: Node | undefined = call.parent;
  while (current) {
    if (isAwaitExpression(current)) {
      return true;
    }
    if (
      isArrowFunction(current) ||
      isFunctionExpression(current) ||
      isFunctionDeclaration(current) ||
      isMethodDeclaration(current) ||
      isBlock(current) ||
      isSourceFile(current)
    ) {
      return false;
    }
    current = current.parent;
  }
  return false;
}

function deferringIdentifiersIn(
  expression: Node,
  at: Node,
  watched: ReadonlySet<string>,
  slots: readonly BoundedSlot[],
  sourceFile: SourceFile
): Identifier[] {
  return [
    ...watchedIdentifiersIn(expression, watched, slots, sourceFile),
    ...aliasedWatchedIdentifiersIn(
      expression,
      aliasesInScopeOf(at),
      watched,
      slots,
      sourceFile
    ),
  ];
}

function statementListOf(node: Node): readonly Statement[] | null {
  if (
    isBlock(node) ||
    isSourceFile(node) ||
    isCaseClause(node) ||
    isDefaultClause(node)
  ) {
    return node.statements;
  }
  return null;
}

function precedingAwaitedWaits(
  parent: Node,
  child: Node,
  watched: ReadonlySet<string>,
  slots: readonly BoundedSlot[],
  sourceFile: SourceFile
): Identifier[] {
  const found: Identifier[] = [];
  for (const statement of precedingStatementsOf(parent, child)) {
    found.push(
      ...awaitedWatchedIdentifiersIn(statement, watched, slots, sourceFile)
    );
  }
  return found;
}

function precedingStatementsOf(
  parent: Node,
  child: Node
): readonly Statement[] {
  const statements = statementListOf(parent);
  if (statements === null) {
    return [];
  }
  const index = (statements as readonly Node[]).indexOf(child);
  return index > 0 ? statements.slice(0, index) : [];
}

function aliasesInScopeOf(node: Node): ReadonlyMap<string, Node> {
  const aliases = new Map<string, Node>();
  let child: Node = node;
  let parent: Node | undefined = node.parent;
  while (parent) {
    addUnshadowed(
      aliases,
      localAliasInitializers(precedingStatementsOf(parent, child))
    );
    child = parent;
    parent = parent.parent;
  }
  return aliases;
}

function addUnshadowed(
  into: Map<string, Node>,
  from: ReadonlyMap<string, Node>
): void {
  for (const [name, initializer] of from) {
    if (!into.has(name)) {
      into.set(name, initializer);
    }
  }
}

function localAliasInitializers(
  statements: readonly Statement[]
): Map<string, Node> {
  const aliases = new Map<string, Node>();
  for (const statement of statements) {
    if (!isVariableStatement(statement)) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      if (isIdentifier(declaration.name) && declaration.initializer) {
        aliases.set(declaration.name.text, declaration.initializer);
      }
    }
  }
  return aliases;
}

function aliasedWatchedIdentifiersIn(
  expression: Node,
  aliases: ReadonlyMap<string, Node>,
  watched: ReadonlySet<string>,
  slots: readonly BoundedSlot[],
  sourceFile: SourceFile,
  resolved: Set<string> = new Set<string>()
): Identifier[] {
  if (aliases.size === 0) {
    return [];
  }
  const found: Identifier[] = [];
  const visit = (current: Node): void => {
    if (isInBoundedSlot(current, slots, sourceFile)) {
      forEachChild(current, visit);
      return;
    }
    const initializer = aliasInitializerRead(current, aliases, resolved);
    if (initializer) {
      found.push(
        ...watchedIdentifiersIn(initializer, watched, slots, sourceFile),
        ...aliasedWatchedIdentifiersIn(
          initializer,
          aliases,
          watched,
          slots,
          sourceFile,
          resolved
        )
      );
    }
    forEachChild(current, visit);
  };
  visit(expression);
  return found;
}

function aliasInitializerRead(
  current: Node,
  aliases: ReadonlyMap<string, Node>,
  resolved: Set<string>
): Node | undefined {
  if (!(isIdentifier(current) && isLocalBindingRead(current))) {
    return undefined;
  }
  if (resolved.has(current.text)) {
    return undefined;
  }
  const initializer = aliases.get(current.text);
  if (initializer) {
    resolved.add(current.text);
  }
  return initializer;
}

function isLocalBindingRead(id: Node): boolean {
  const parent = id.parent;
  if (!parent) {
    return false;
  }
  if (isPropertyAccessExpression(parent) && parent.name === id) {
    return false;
  }
  return !(isPropertyAssignment(parent) && parent.name === id);
}

function awaitedWatchedIdentifiersIn(
  node: Node,
  watched: ReadonlySet<string>,
  slots: readonly BoundedSlot[],
  sourceFile: SourceFile
): Identifier[] {
  const found: Identifier[] = [];
  const visit = (current: Node): void => {
    if (
      isArrowFunction(current) ||
      isFunctionExpression(current) ||
      isFunctionDeclaration(current) ||
      isMethodDeclaration(current)
    ) {
      return;
    }
    if (isAwaitExpression(current)) {
      found.push(
        ...deferringIdentifiersIn(
          current.expression,
          current,
          watched,
          slots,
          sourceFile
        )
      );
    }
    forEachChild(current, visit);
  };
  visit(node);
  return found;
}

export function enclosingNamedFunction(
  node: Node,
  sourceFile: SourceFile
): string | null {
  let current: Node | undefined = node.parent;
  while (current) {
    if (isMethodDeclaration(current) || isFunctionDeclaration(current)) {
      return current.name?.getText(sourceFile) ?? null;
    }
    if (
      (isArrowFunction(current) || isFunctionExpression(current)) &&
      current.parent &&
      isVariableDeclaration(current.parent)
    ) {
      return current.parent.name.getText(sourceFile);
    }
    current = current.parent;
  }
  return null;
}

export function callPathFrom(
  callName: string,
  watched: ReadonlySet<string>,
  slots: readonly BoundedSlot[] = NO_BOUNDED_SLOTS,
  sourceFile: SourceFile = parseAppModule()
): { waits: string[]; roots: string[] } {
  const waits: string[] = [];
  const roots: string[] = [];
  const visited = new Set<string>();
  let frontier: Node[] = usageSitesOf(callName, sourceFile);

  for (let hop = 0; hop < 16 && frontier.length > 0; hop += 1) {
    const next: Node[] = [];
    for (const site of frontier) {
      waits.push(...waitsAround(site, watched, slots, sourceFile));
      const owner = enclosingNamedFunction(site, sourceFile);
      if (owner === null || visited.has(owner)) {
        continue;
      }
      visited.add(owner);
      const callers = usageSitesOf(owner, sourceFile);
      if (callers.length === 0) {
        roots.push(owner);
        continue;
      }
      next.push(...callers);
    }
    frontier = next;
  }
  return { waits, roots };
}

export function parseSyncLaneDepsModule(): SourceFile {
  return parseModuleSource(
    readFileSync(syncLaneDepsModulePath, "utf8"),
    syncLaneDepsModulePath
  );
}
