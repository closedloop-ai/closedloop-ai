import { posix } from "node:path";
import ts from "typescript6";
import {
  SERVER_FLAG_DESCRIPTOR_KEY_PROPERTY,
  serverFlagDefinerName,
} from "./posthog-flag-server-sites";

export type SourceLoader = (repoRelativePath: string) => string | undefined;

export type ResolvedKey =
  | { readonly key: string; readonly reason: "" }
  | { readonly key: undefined; readonly reason: string };

export type ImportBinding = {
  readonly moduleSpecifier: string;
  readonly imported: string;
};

export type ModuleFacts = {
  readonly file: string;
  readonly source: ts.SourceFile;
  readonly constants: ReadonlyMap<string, ts.Expression>;
  readonly objects: ReadonlyMap<string, ReadonlyMap<string, ts.Expression>>;
  readonly exported: ReadonlySet<string>;
  readonly imports: ReadonlyMap<string, ImportBinding>;
};

export type ModuleIndex = {
  readonly files: readonly string[];
  factsFor(file: string): ModuleFacts | undefined;
  resolve(file: string, expression: ts.Expression): ResolvedKey;
};

export const MAX_RESOLUTION_HOPS = 8;

export function createModuleIndex(
  files: readonly string[],
  load: SourceLoader
): ModuleIndex {
  const cache = new Map<string, ModuleFacts | undefined>();
  const known = new Set(files);

  const factsFor = (file: string): ModuleFacts | undefined => {
    if (cache.has(file)) {
      return cache.get(file);
    }
    const text = load(file);
    const facts =
      text === undefined
        ? undefined
        : indexModule(file, parseSource(file, text));
    cache.set(file, facts);
    return facts;
  };

  const index: ModuleIndex = {
    files,
    factsFor,
    resolve: (file, expression) =>
      resolveExpression(
        { factsFor, known },
        file,
        expression,
        MAX_RESOLUTION_HOPS
      ),
  };
  return index;
}

export function parseSource(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    scriptKindFor(file)
  );
}

export function scriptKindFor(file: string): ts.ScriptKind {
  return file.endsWith(".tsx") || file.endsWith(".jsx")
    ? ts.ScriptKind.TSX
    : ts.ScriptKind.TS;
}

export function lineOf(source: ts.SourceFile, node: ts.Node): number {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

export function stripAssertions(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isParenthesizedExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

export function literalText(node: ts.Node): string | undefined {
  if (ts.isStringLiteral(node)) {
    return node.text;
  }
  return ts.isNoSubstitutionTemplateLiteral(node) ? node.text : undefined;
}

function indexModule(file: string, source: ts.SourceFile): ModuleFacts {
  const constants = new Map<string, ts.Expression>();
  const objects = new Map<string, ReadonlyMap<string, ts.Expression>>();
  const exported = new Set<string>();
  const imports = new Map<string, ImportBinding>();

  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      collectNamedBindings(
        statement.importClause?.namedBindings,
        statement.moduleSpecifier,
        source,
        imports
      );
      continue;
    }
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier) {
      collectNamedBindings(
        statement.exportClause,
        statement.moduleSpecifier,
        source,
        imports
      );
      continue;
    }
    if (!ts.isVariableStatement(statement)) {
      continue;
    }
    const isExported = hasExportModifier(statement);
    for (const declaration of statement.declarationList.declarations) {
      indexDeclaration(declaration, source, {
        constants,
        objects,
        exported,
        isExported,
      });
    }
  }

  return { file, source, constants, objects, exported, imports };
}

type DeclarationSink = {
  constants: Map<string, ts.Expression>;
  objects: Map<string, ReadonlyMap<string, ts.Expression>>;
  exported: Set<string>;
  isExported: boolean;
};

function indexDeclaration(
  declaration: ts.VariableDeclaration,
  source: ts.SourceFile,
  sink: DeclarationSink
): void {
  if (!(ts.isIdentifier(declaration.name) && declaration.initializer)) {
    return;
  }
  const name = declaration.name.text;
  if (sink.isExported) {
    sink.exported.add(name);
  }
  sink.constants.set(name, declaration.initializer);

  const initializer = stripAssertions(declaration.initializer);
  if (ts.isObjectLiteralExpression(initializer)) {
    sink.objects.set(name, objectMembers(initializer, source));
  }
}

function objectMembers(
  literal: ts.ObjectLiteralExpression,
  source: ts.SourceFile
): ReadonlyMap<string, ts.Expression> {
  const members = new Map<string, ts.Expression>();
  for (const property of literal.properties) {
    if (!(ts.isPropertyAssignment(property) && property.name)) {
      continue;
    }
    const key = ts.isComputedPropertyName(property.name)
      ? undefined
      : property.name.getText(source).replace(QUOTE_WRAPPER, "$1");
    if (key !== undefined) {
      members.set(key, property.initializer);
    }
  }
  return members;
}

function collectNamedBindings(
  clause: ts.NamedImportBindings | ts.NamedExportBindings | undefined,
  specifier: ts.Expression,
  source: ts.SourceFile,
  sink: Map<string, ImportBinding>
): void {
  if (!(clause && (ts.isNamedImports(clause) || ts.isNamedExports(clause)))) {
    return;
  }
  const moduleSpecifier = literalText(specifier);
  if (moduleSpecifier === undefined) {
    return;
  }
  for (const element of clause.elements) {
    sink.set(element.name.text, {
      moduleSpecifier,
      imported: (element.propertyName ?? element.name).getText(source),
    });
  }
}

function hasExportModifier(statement: ts.VariableStatement): boolean {
  return (
    statement.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
    ) === true
  );
}

type ResolverEnv = {
  factsFor(file: string): ModuleFacts | undefined;
  known: ReadonlySet<string>;
};

function resolveExpression(
  env: ResolverEnv,
  file: string,
  expression: ts.Expression,
  hops: number
): ResolvedKey {
  if (hops <= 0) {
    return {
      key: undefined,
      reason: "alias chain is longer than the resolver follows, or is a cycle",
    };
  }
  const node = stripAssertions(expression);

  const literal = literalText(node);
  if (literal !== undefined) {
    return { key: literal, reason: "" };
  }
  if (ts.isIdentifier(node)) {
    return resolveIdentifier(env, file, node.text, hops);
  }
  if (ts.isPropertyAccessExpression(node)) {
    return resolveMember(env, file, node, hops);
  }
  if (ts.isCallExpression(node)) {
    const declared = resolveDefinerCall(env, file, node, hops);
    if (declared !== undefined) {
      return declared;
    }
  }
  return {
    key: undefined,
    reason: `expression is a ${ts.SyntaxKind[node.kind]}, which is not a literal, a named constant, a member of a constant object, or a declared server flag`,
  };
}

function resolveIdentifier(
  env: ResolverEnv,
  file: string,
  name: string,
  hops: number
): ResolvedKey {
  const facts = env.factsFor(file);
  if (facts === undefined) {
    return { key: undefined, reason: `could not read ${file}` };
  }

  const local = facts.constants.get(name);
  if (local !== undefined) {
    return resolveExpression(env, file, local, hops - 1);
  }

  const binding = facts.imports.get(name);
  if (binding === undefined) {
    return {
      key: undefined,
      reason: `"${name}" is neither a module-level constant in ${file} nor one of its named imports`,
    };
  }
  const target = resolveModulePath(env.known, file, binding.moduleSpecifier);
  if (target === undefined) {
    return {
      key: undefined,
      reason: `"${name}" comes from "${binding.moduleSpecifier}", which is outside the scanned source roots`,
    };
  }
  return resolveIdentifier(env, target, binding.imported, hops - 1);
}

function resolveMember(
  env: ResolverEnv,
  file: string,
  node: ts.PropertyAccessExpression,
  hops: number
): ResolvedKey {
  const objectNode = stripAssertions(node.expression);
  if (!ts.isIdentifier(objectNode)) {
    return {
      key: undefined,
      reason: "member access is not rooted at a named constant object",
    };
  }
  const owner = locateObject(env, file, objectNode.text, hops);
  if (owner === undefined) {
    return (
      descriptorKeyOf(env, file, node, hops) ?? {
        key: undefined,
        reason: `"${objectNode.text}" is not a constant object the scan can resolve from ${file}`,
      }
    );
  }
  const member = owner.members.get(node.name.text);
  if (member === undefined) {
    return {
      key: undefined,
      reason: `"${objectNode.text}" has no statically declared member "${node.name.text}"`,
    };
  }
  return resolveExpression(env, owner.file, member, hops - 1);
}

type LocatedObject = {
  readonly file: string;
  readonly members: ReadonlyMap<string, ts.Expression>;
};

function locateObject(
  env: ResolverEnv,
  file: string,
  name: string,
  hops: number
): LocatedObject | undefined {
  if (hops <= 0) {
    return undefined;
  }
  const facts = env.factsFor(file);
  if (facts === undefined) {
    return undefined;
  }
  const local = facts.objects.get(name);
  if (local !== undefined) {
    return { file, members: local };
  }
  const alias = facts.constants.get(name);
  if (alias !== undefined) {
    const target = stripAssertions(alias);
    if (ts.isIdentifier(target) && target.text !== name) {
      return locateObject(env, file, target.text, hops - 1);
    }
  }
  const binding = facts.imports.get(name);
  if (binding === undefined) {
    return undefined;
  }
  const target = resolveModulePath(env.known, file, binding.moduleSpecifier);
  return target === undefined
    ? undefined
    : locateObject(env, target, binding.imported, hops - 1);
}

export function resolveModulePath(
  known: ReadonlySet<string>,
  fromFile: string,
  moduleSpecifier: string,
  suffixes: readonly string[] = MODULE_SUFFIXES
): string | undefined {
  for (const candidate of candidatePaths(fromFile, moduleSpecifier)) {
    const resolved = firstKnownExtension(known, candidate, suffixes);
    if (resolved !== undefined) {
      return resolved;
    }
  }
  return undefined;
}

function candidatePaths(fromFile: string, moduleSpecifier: string): string[] {
  const repoMatch = REPO_MODULE_SPECIFIER.exec(moduleSpecifier);
  if (repoMatch) {
    return [
      `packages/${repoMatch[1]}/${repoMatch[2]}`,
      `packages/${repoMatch[1]}/src/${repoMatch[2]}`,
    ];
  }
  if (moduleSpecifier.startsWith(".")) {
    return [posix.join(posix.dirname(fromFile), moduleSpecifier)];
  }
  const appMatch = APP_ALIAS_SPECIFIER.exec(moduleSpecifier);
  const appRoot = APP_ROOT_OF_FILE.exec(fromFile);
  return appMatch && appRoot ? [`${appRoot[1]}/${appMatch[1]}`] : [];
}

function firstKnownExtension(
  known: ReadonlySet<string>,
  base: string,
  suffixes: readonly string[]
): string | undefined {
  for (const suffix of suffixes) {
    const candidate = `${base}${suffix}`;
    if (known.has(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

const MODULE_SUFFIXES = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"] as const;
const REPO_MODULE_SPECIFIER = /^@repo\/([^/]+)\/(.+)$/;
const APP_ALIAS_SPECIFIER = /^@\/(.+)$/;
const APP_ROOT_OF_FILE = /^(apps\/[^/]+)\//;
const QUOTE_WRAPPER = /^["'`](.*)["'`]$/;

function descriptorKeyOf(
  env: ResolverEnv,
  file: string,
  node: ts.PropertyAccessExpression,
  hops: number
): ResolvedKey | undefined {
  if (node.name.text !== SERVER_FLAG_DESCRIPTOR_KEY_PROPERTY) {
    return undefined;
  }
  return resolveDescriptor(env, file, node.expression, hops - 1);
}

function resolveDescriptor(
  env: ResolverEnv,
  file: string,
  expression: ts.Expression,
  hops: number
): ResolvedKey | undefined {
  if (hops <= 0) {
    return undefined;
  }
  const node = stripAssertions(expression);
  if (ts.isCallExpression(node)) {
    return resolveDefinerCall(env, file, node, hops);
  }
  return ts.isIdentifier(node)
    ? resolveDescriptorName(env, file, node.text, hops)
    : undefined;
}

function resolveDescriptorName(
  env: ResolverEnv,
  file: string,
  name: string,
  hops: number
): ResolvedKey | undefined {
  if (hops <= 0) {
    return undefined;
  }
  const facts = env.factsFor(file);
  if (facts === undefined) {
    return undefined;
  }
  const local = facts.constants.get(name);
  if (local !== undefined) {
    return resolveDescriptor(env, file, local, hops - 1);
  }
  const binding = facts.imports.get(name);
  if (binding === undefined) {
    return undefined;
  }
  const target = resolveModulePath(env.known, file, binding.moduleSpecifier);
  return target === undefined
    ? undefined
    : resolveDescriptorName(env, target, binding.imported, hops - 1);
}

function resolveDefinerCall(
  env: ResolverEnv,
  file: string,
  node: ts.CallExpression,
  hops: number
): ResolvedKey | undefined {
  const facts = env.factsFor(file);
  if (facts === undefined) {
    return undefined;
  }
  const definer = serverFlagDefinerName(
    node,
    (local) => facts.imports.get(local)?.imported ?? local
  );
  if (definer === undefined) {
    return undefined;
  }
  const argument = node.arguments.at(0);
  if (argument === undefined) {
    return {
      key: undefined,
      reason: `"${definer}" declares a server flag with no key argument`,
    };
  }
  return resolveExpression(env, file, argument, hops - 1);
}
