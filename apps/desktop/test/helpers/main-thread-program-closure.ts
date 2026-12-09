import path from "node:path";
import ts from "typescript6";
import { staticImportSpecifier } from "./main-thread-symbol-guard.js";

export type MainProgram = {
  program: ts.Program;
  checker: ts.TypeChecker;
  host: ts.CompilerHost;
  srcDir: string;
};

export const REQUIRE_IDENTIFIER = "require";
const MODULE_IDENTIFIER = "module";
const NODE_MODULES_SEGMENT = `${path.sep}node_modules${path.sep}`;

export function createMainProgram(options: {
  tsconfigPath: string;
  srcDir: string;
  entries: readonly string[];
  overlay?: ReadonlyMap<string, string>;
}): MainProgram {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    options.tsconfigPath,
    undefined,
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(
          ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")
        );
      },
    }
  );
  if (parsed === undefined) {
    throw new Error(`could not parse ${options.tsconfigPath}`);
  }
  const host = ts.createCompilerHost(parsed.options, true);
  if (options.overlay !== undefined) {
    applyOverlay(host, options.overlay);
  }
  const program = ts.createProgram({
    rootNames: [...options.entries],
    options: parsed.options,
    host,
  });
  return {
    program,
    checker: program.getTypeChecker(),
    host,
    srcDir: options.srcDir,
  };
}

function applyOverlay(
  host: ts.CompilerHost,
  overlay: ReadonlyMap<string, string>
): void {
  const directories = new Set<string>();
  for (const file of overlay.keys()) {
    for (
      let dir = path.dirname(file);
      !directories.has(dir);
      dir = path.dirname(dir)
    ) {
      directories.add(dir);
    }
  }
  const { fileExists, readFile, getSourceFile, directoryExists, realpath } =
    host;
  host.fileExists = (file) => overlay.has(file) || fileExists.call(host, file);
  host.readFile = (file) => overlay.get(file) ?? readFile.call(host, file);
  host.directoryExists = (dir) =>
    directories.has(dir) || (directoryExists?.call(host, dir) ?? false);
  host.realpath = (file) =>
    overlay.has(file) ? file : (realpath?.call(host, file) ?? file);
  host.getSourceFile = (
    file,
    languageVersionOrOptions,
    onError,
    shouldCreate
  ) => {
    const text = overlay.get(file);
    return text === undefined
      ? getSourceFile.call(
          host,
          file,
          languageVersionOrOptions,
          onError,
          shouldCreate
        )
      : ts.createSourceFile(file, text, languageVersionOrOptions, true);
  };
}

export function isImportOrRequireCall(
  node: ts.Node
): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) &&
        node.expression.text === REQUIRE_IDENTIFIER))
  );
}

function isModuleRequireCall(node: ts.Node): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === MODULE_IDENTIFIER &&
    node.expression.name.text === REQUIRE_IDENTIFIER
  );
}

function staticRuntimeSpecifier(
  node: ts.Node
): ts.StringLiteralLike | undefined {
  const imported = staticImportSpecifier(node);
  if (imported !== undefined) {
    return imported;
  }
  if (
    ts.isImportEqualsDeclaration(node) &&
    !node.isTypeOnly &&
    ts.isExternalModuleReference(node.moduleReference) &&
    ts.isStringLiteral(node.moduleReference.expression)
  ) {
    return node.moduleReference.expression;
  }
  return undefined;
}

function runtimeSpecifiers(source: ts.SourceFile): ts.StringLiteralLike[] {
  const specifiers: ts.StringLiteralLike[] = [];
  const visit = (node: ts.Node): void => {
    const staticSpecifier = staticRuntimeSpecifier(node);
    if (staticSpecifier !== undefined) {
      specifiers.push(staticSpecifier);
      return;
    }
    if (isImportOrRequireCall(node) || isModuleRequireCall(node)) {
      const [argument] = node.arguments;
      if (argument !== undefined && ts.isStringLiteralLike(argument)) {
        specifiers.push(argument);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers;
}

function resolveSpecifier(
  main: MainProgram,
  source: ts.SourceFile,
  specifier: ts.StringLiteralLike,
  cache: ts.ModuleResolutionCache
): string | undefined {
  const options = main.program.getCompilerOptions();
  const resolved = ts.resolveModuleName(
    specifier.text,
    source.fileName,
    options,
    main.host,
    cache,
    undefined,
    ts.getModeForUsageLocation(source, specifier, options)
  ).resolvedModule;
  if (
    resolved === undefined ||
    resolved.extension === ts.Extension.Dts ||
    resolved.resolvedFileName.includes(NODE_MODULES_SEGMENT)
  ) {
    return undefined;
  }
  return path.resolve(resolved.resolvedFileName);
}

export function runtimeClosure(main: MainProgram, entry: string): Set<string> {
  const cache = ts.createModuleResolutionCache(
    main.program.getCurrentDirectory(),
    (file) => file,
    main.program.getCompilerOptions()
  );
  const seen = new Set<string>();
  const pending = [path.resolve(entry)];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (seen.has(file)) {
      continue;
    }
    const source = main.program.getSourceFile(file);
    if (source === undefined) {
      throw new Error(
        `${file} is in the runtime closure but not in the program`
      );
    }
    seen.add(file);
    for (const specifier of runtimeSpecifiers(source)) {
      const resolved = resolveSpecifier(main, source, specifier, cache);
      if (resolved !== undefined && !seen.has(resolved)) {
        pending.push(resolved);
      }
    }
  }
  return seen;
}

export function displayPath(srcDir: string, file: string): string {
  const underSrc = path.relative(srcDir, file);
  const relative = underSrc.startsWith("..")
    ? path.relative(path.resolve(srcDir, "../../.."), file)
    : underSrc;
  return relative.split(path.sep).join("/");
}

export function displayClosure(
  main: MainProgram,
  closure: Iterable<string>
): Set<string> {
  return new Set([...closure].map((file) => displayPath(main.srcDir, file)));
}
