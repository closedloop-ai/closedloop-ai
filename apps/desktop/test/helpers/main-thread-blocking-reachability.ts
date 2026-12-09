import path from "node:path";
import ts from "typescript6";
import {
  displayPath,
  isImportOrRequireCall,
  type MainProgram,
  REQUIRE_IDENTIFIER,
} from "./main-thread-program-closure.js";
import {
  enclosingOf,
  isDeclarationName,
  isDirectCallee,
  isMemberName,
  isNonValueSubtree,
  isStaticMemberObject,
  withoutCasts,
} from "./main-thread-reference-syntax.js";

export const HopRule = {
  SinkReference: "sink-reference",
  DerivedReference: "derived-reference",
  NamespaceEscape: "namespace-escape",
  SinkModuleLoad: "sink-module-load",
  DynamicSpecifier: "dynamic-specifier",
  LoaderEscape: "loader-escape",
} as const;
export type HopRule = (typeof HopRule)[keyof typeof HopRule];

export const Loader = {
  Require: "require",
  ModuleRequire: "module.require",
  GetBuiltinModule: "process.getBuiltinModule",
} as const;
export type Loader = (typeof Loader)[keyof typeof Loader];

export type BlockingSinks = {
  builtin: Readonly<Record<string, readonly string[]>>;
  project: Readonly<Record<string, readonly string[]>>;
};

export type HopFinding = {
  file: string;
  enclosing: string;
  sink: string;
  rule: HopRule;
  line: number;
};

export type DerivedSinkLabel = `${string}#${string}`;

export const DYNAMIC_SINK = "<dynamic>";
const QUOTES = /^"|"$/g;

type LoaderOwner = { member: string; loader: Loader };

const LOADER_MEMBERS: readonly (LoaderOwner & { globalName: string })[] = [
  {
    globalName: "process",
    member: "getBuiltinModule",
    loader: Loader.GetBuiltinModule,
  },
  { globalName: "module", member: "require", loader: Loader.ModuleRequire },
];

export function derivedSink(file: string, enclosing: string): DerivedSinkLabel {
  return `${file}#${enclosing}`;
}

function canonicalSymbol(
  checker: ts.TypeChecker,
  symbol: ts.Symbol
): ts.Symbol {
  const target = hasSymbolFlag(symbol, ts.SymbolFlags.Alias)
    ? checker.getAliasedSymbol(symbol)
    : symbol;
  return checker.getExportSymbolOfSymbol(target);
}

type SinkIndex = {
  functions: Map<ts.Symbol, string>;
  derived: Map<ts.Symbol, string>;
  modules: Map<ts.Symbol, string | null>;
  ambient: Map<string, ts.Symbol>;
  loaders: Map<ts.Symbol, Loader>;
  loaderOwners: Map<ts.Symbol, LoaderOwner>;
};

function indexSinks(main: MainProgram, sinks: BlockingSinks): SinkIndex {
  const { checker } = main;
  const functions = new Map<ts.Symbol, string>();
  const addExports = (
    moduleSymbol: ts.Symbol,
    names: readonly string[],
    label: string
  ) => {
    const exports = new Map(
      checker
        .getExportsOfModule(moduleSymbol)
        .map((symbol) => [symbol.name, symbol])
    );
    for (const name of names) {
      const symbol = exports.get(name);
      if (symbol === undefined) {
        throw new Error(
          `blocking sink ${label}#${name} is not exported any more`
        );
      }
      functions.set(canonicalSymbol(checker, symbol), name);
    }
  };
  const ambient = new Map(
    checker
      .getAmbientModules()
      .map((symbol) => [symbol.name.replace(QUOTES, ""), symbol])
  );
  for (const [moduleName, names] of Object.entries(sinks.builtin)) {
    const moduleSymbol = ambient.get(moduleName);
    if (moduleSymbol === undefined) {
      throw new Error(`ambient module ${moduleName} is not in the program`);
    }
    addExports(moduleSymbol, names, moduleName);
  }
  for (const [file, names] of Object.entries(sinks.project)) {
    const source = main.program.getSourceFile(path.join(main.srcDir, file));
    const moduleSymbol = source && checker.getSymbolAtLocation(source);
    if (moduleSymbol === undefined) {
      throw new Error(`blocking sink module ${file} is not in the program`);
    }
    addExports(moduleSymbol, names, file);
  }
  return {
    functions,
    derived: new Map(),
    modules: new Map(),
    ambient,
    ...indexLoaders(checker),
  };
}

function indexLoaders(
  checker: ts.TypeChecker
): Pick<SinkIndex, "loaders" | "loaderOwners"> {
  const loaders = new Map<ts.Symbol, Loader>();
  const loaderOwners = new Map<ts.Symbol, LoaderOwner>();
  for (const { globalName, member, loader } of LOADER_MEMBERS) {
    const owner = checker.resolveName(
      globalName,
      undefined,
      ts.SymbolFlags.Value,
      false
    );
    const memberSymbol =
      owner && checker.getTypeOfSymbol(owner).getProperty(member);
    if (owner === undefined || memberSymbol === undefined) {
      throw new Error(`the global ${loader} is not declared in the program`);
    }
    loaders.set(memberSymbol, loader);
    loaderOwners.set(owner, { member, loader });
  }
  return { loaders, loaderOwners };
}

function moduleLabel(main: MainProgram, moduleSymbol: ts.Symbol): string {
  const declaration =
    moduleSymbol.valueDeclaration ?? moduleSymbol.declarations?.[0];
  if (declaration !== undefined && ts.isSourceFile(declaration)) {
    return displayPath(main.srcDir, declaration.fileName);
  }
  return moduleSymbol.name.replace(QUOTES, "");
}

type ScanContext = {
  main: MainProgram;
  index: SinkIndex;
  source: ts.SourceFile;
  file: string;
  sites: Site[];
};

type Site = { finding: HopFinding; taint: ts.Node | undefined };

function sinkModule(context: ScanContext, symbol: ts.Symbol): string | null {
  const { main, index } = context;
  if (!hasSymbolFlag(symbol, ts.SymbolFlags.ValueModule)) {
    return null;
  }
  const cached = index.modules.get(symbol);
  if (cached !== undefined) {
    return cached;
  }
  const isSink = (exported: ts.Symbol): boolean => {
    const canonical = canonicalSymbol(main.checker, exported);
    return index.functions.has(canonical) || index.derived.has(canonical);
  };
  const carries = main.checker.getExportsOfModule(symbol).some(isSink);
  const label = carries ? moduleLabel(main, symbol) : null;
  index.modules.set(symbol, label);
  return label;
}

function bindingElementProperty(
  checker: ts.TypeChecker,
  element: ts.BindingElement
): ts.Symbol | undefined {
  if (
    !ts.isObjectBindingPattern(element.parent) ||
    element.dotDotDotToken !== undefined
  ) {
    return undefined;
  }
  const key = element.propertyName ?? element.name;
  if (!(ts.isIdentifier(key) || ts.isStringLiteral(key))) {
    return undefined;
  }
  return checker.getTypeAtLocation(element.parent).getProperty(key.text);
}

function report(
  context: ScanContext,
  node: ts.Node,
  sink: string,
  rule: HopRule
): void {
  const enclosing = enclosingOf(node);
  context.sites.push({
    finding: {
      file: context.file,
      enclosing: enclosing.name,
      sink,
      rule,
      line:
        context.source.getLineAndCharacterOfPosition(
          node.getStart(context.source)
        ).line + 1,
    },
    taint: enclosing.declarationName,
  });
}

function reportSink(
  context: ScanContext,
  node: ts.Node,
  symbol: ts.Symbol | undefined
): boolean {
  if (symbol === undefined) {
    return false;
  }
  const { checker } = context.main;
  const canonical = canonicalSymbol(checker, symbol);
  const name = context.index.functions.get(canonical);
  if (name !== undefined) {
    report(context, node, name, HopRule.SinkReference);
    return true;
  }
  const derived = context.index.derived.get(canonical);
  if (derived !== undefined) {
    report(context, node, derived, HopRule.DerivedReference);
    return true;
  }
  return false;
}

function checkIdentifier(context: ScanContext, node: ts.Identifier): void {
  if (isDeclarationName(node)) {
    return;
  }
  if (
    node.text === REQUIRE_IDENTIFIER &&
    !isDirectCallee(node) &&
    !isMemberName(node)
  ) {
    report(context, node, Loader.Require, HopRule.LoaderEscape);
    return;
  }
  const { checker } = context.main;
  const symbol = checker.getSymbolAtLocation(node);
  if (symbol === undefined || reportSink(context, node, symbol)) {
    return;
  }
  const namespace = sinkModule(context, canonicalSymbol(checker, symbol));
  if (namespace !== null && !isStaticMemberObject(node)) {
    report(context, node, namespace, HopRule.NamespaceEscape);
  }
}

function loaderAccessed(
  context: ScanContext,
  access: ts.PropertyAccessExpression | ts.ElementAccessExpression
): Loader | undefined {
  const key = ts.isPropertyAccessExpression(access)
    ? access.name
    : access.argumentExpression;
  if (!(ts.isMemberName(key) || ts.isStringLiteralLike(key))) {
    return undefined;
  }
  const { checker } = context.main;
  const { index } = context;
  const member = checker.getSymbolAtLocation(key);
  const typed = member && index.loaders.get(member);
  if (typed !== undefined) {
    return typed;
  }
  const object = withoutCasts(access.expression);
  const owner = checker.getSymbolAtLocation(
    ts.isPropertyAccessExpression(object) ? object.name : object
  );
  const loader = owner && index.loaderOwners.get(owner);
  return loader !== undefined && loader.member === key.text
    ? loader.loader
    : undefined;
}

function isLoaderCall(context: ScanContext, node: ts.CallExpression): boolean {
  const callee = node.expression;
  if (isImportOrRequireCall(node)) {
    return true;
  }
  return (
    (ts.isPropertyAccessExpression(callee) ||
      ts.isElementAccessExpression(callee)) &&
    loaderAccessed(context, callee) !== undefined
  );
}

function checkCall(context: ScanContext, node: ts.CallExpression): void {
  const { checker } = context.main;
  if (isLoaderCall(context, node)) {
    const [argument] = node.arguments;
    if (argument === undefined || !ts.isStringLiteralLike(argument)) {
      report(context, node, DYNAMIC_SINK, HopRule.DynamicSpecifier);
      return;
    }
    const loaded = loadedModuleSymbol(context, argument);
    const label = loaded && sinkModule(context, loaded);
    if (label) {
      report(context, node, label, HopRule.SinkModuleLoad);
    }
    return;
  }
  const returned = checker.getTypeAtLocation(node).getSymbol();
  const label =
    returned && sinkModule(context, canonicalSymbol(checker, returned));
  if (label) {
    report(context, node, label, HopRule.SinkModuleLoad);
  }
}

function loadedModuleSymbol(
  context: ScanContext,
  specifier: ts.StringLiteralLike
): ts.Symbol | undefined {
  const { checker, program } = context.main;
  const direct = checker.getSymbolAtLocation(specifier);
  if (direct !== undefined) {
    return direct;
  }
  const ambient = context.index.ambient.get(specifier.text);
  if (ambient !== undefined) {
    return ambient;
  }
  const resolved = ts.resolveModuleName(
    specifier.text,
    context.source.fileName,
    program.getCompilerOptions(),
    context.main.host
  ).resolvedModule;
  const target = resolved && program.getSourceFile(resolved.resolvedFileName);
  return target && checker.getSymbolAtLocation(target);
}

function checkShorthand(
  context: ScanContext,
  node: ts.ShorthandPropertyAssignment
): boolean {
  if (node.name.text === REQUIRE_IDENTIFIER) {
    report(context, node, Loader.Require, HopRule.LoaderEscape);
  } else {
    checkShorthandValue(context, node);
  }
  return node.objectAssignmentInitializer !== undefined;
}

function checkBindingElement(
  context: ScanContext,
  node: ts.BindingElement
): void {
  const property = bindingElementProperty(context.main.checker, node);
  if (reportSink(context, node, property)) {
    return;
  }
  const loader = property && context.index.loaders.get(property);
  if (loader !== undefined) {
    report(context, node, loader, HopRule.LoaderEscape);
  }
}

function checkNode(context: ScanContext, node: ts.Node): boolean {
  if (ts.isShorthandPropertyAssignment(node)) {
    return checkShorthand(context, node);
  }
  if (ts.isBindingElement(node)) {
    checkBindingElement(context, node);
    return true;
  }
  if (
    ts.isStringLiteralLike(node) &&
    ts.isElementAccessExpression(node.parent) &&
    node.parent.argumentExpression === node
  ) {
    reportSink(context, node, context.main.checker.getSymbolAtLocation(node));
    return false;
  }
  if (ts.isIdentifier(node)) {
    checkIdentifier(context, node);
    return false;
  }
  if (
    (ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)) &&
    !isDirectCallee(node)
  ) {
    const loader = loaderAccessed(context, node);
    if (loader !== undefined) {
      report(context, node, loader, HopRule.LoaderEscape);
    }
    return true;
  }
  if (ts.isCallExpression(node)) {
    checkCall(context, node);
  }
  return true;
}

function scanFile(context: ScanContext): void {
  const visit = (node: ts.Node): void => {
    if (isNonValueSubtree(node)) {
      return;
    }
    if (!checkNode(context, node)) {
      return;
    }
    if (ts.isBindingElement(node)) {
      if (node.initializer !== undefined) {
        visit(node.initializer);
      }
      if (!ts.isIdentifier(node.name)) {
        visit(node.name);
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(context.source, visit);
}

function deriveSinks(
  checker: ts.TypeChecker,
  index: SinkIndex,
  sites: readonly Site[],
  isAllowed: (finding: HopFinding) => boolean
): boolean {
  let grew = false;
  for (const { finding, taint } of sites) {
    const symbol =
      taint !== undefined && isAllowed(finding)
        ? checker.getSymbolAtLocation(taint)
        : undefined;
    const canonical = symbol && canonicalSymbol(checker, symbol);
    if (
      canonical !== undefined &&
      !index.functions.has(canonical) &&
      !index.derived.has(canonical)
    ) {
      index.derived.set(
        canonical,
        derivedSink(finding.file, finding.enclosing)
      );
      grew = true;
    }
  }
  if (grew) {
    index.modules.clear();
  }
  return grew;
}

export function findBlockingHops(
  main: MainProgram,
  files: Iterable<string>,
  sinks: BlockingSinks,
  isAllowed: (finding: HopFinding) => boolean = () => false
): HopFinding[] {
  const index = indexSinks(main, sinks);
  const sources = [...files].sort().map((file) => {
    const source = main.program.getSourceFile(file);
    if (source === undefined) {
      throw new Error(`${file} is not in the program`);
    }
    return { source, file: displayPath(main.srcDir, file) };
  });
  const scan = (): Site[] => {
    const sites: Site[] = [];
    for (const { source, file } of sources) {
      scanFile({ main, index, source, file, sites });
    }
    return sites;
  };
  let sites = scan();
  while (deriveSinks(main.checker, index, sites, isAllowed)) {
    sites = scan();
  }
  return sites.map((site) => site.finding);
}

function hasSymbolFlag(symbol: ts.Symbol, flag: ts.SymbolFlags): boolean {
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript stores symbol flags as a bitmask.
  return (symbol.flags & flag) !== 0;
}

function checkShorthandValue(
  context: ScanContext,
  node: ts.ShorthandPropertyAssignment
): void {
  const { checker } = context.main;
  const symbol = checker.getShorthandAssignmentValueSymbol(node);
  if (symbol === undefined || reportSink(context, node, symbol)) {
    return;
  }
  const namespace = sinkModule(context, canonicalSymbol(checker, symbol));
  if (namespace !== null) {
    report(context, node, namespace, HopRule.NamespaceEscape);
  }
}
