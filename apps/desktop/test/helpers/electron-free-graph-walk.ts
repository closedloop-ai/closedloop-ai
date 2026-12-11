import { existsSync } from "node:fs";
import path from "node:path";
import ts from "typescript6";
import { forEachNode, parseTypeScriptFile } from "./ts-ast.js";

export const ELECTRON_ONLY_SPECIFIERS = [
  "electron",
  "electron-log",
  "electron-store",
];

const ALLOWED_UNRESOLVED_TARGETS: readonly string[] = [];

const TS_EXTENSIONS = [".ts", ".tsx"];

const SUFFIX_EXTENSIONS: ReadonlyArray<readonly [string, readonly string[]]> = [
  [".mjs", [".mts"]],
  [".cjs", [".cts"]],
  [".jsx", [".tsx"]],
  [".js", [".ts", ".tsx"]],
];

export type BannedReference = {
  specifier: string;
  chain: string[];
};

export type UnresolvedImport = {
  specifier: string;
  from: string;
  target: string;
};

export type GraphWalk = {
  references: BannedReference[];
  unresolved: UnresolvedImport[];
};

export function electronOnlyViolations(entries: Map<string, string>): {
  violations: string[];
  unreadable: string[];
} {
  const violations: string[] = [];
  const unreadable: string[] = [];
  for (const [name, sourcePath] of entries) {
    const walk = electronOnlyReferencesReachableFrom(sourcePath);
    for (const found of walk.references) {
      violations.push(
        `  [${name}] ${found.specifier}\n      ${found.chain.join("\n   -> ")}`
      );
    }
    for (const miss of walk.unresolved) {
      if (!ALLOWED_UNRESOLVED_TARGETS.includes(miss.target)) {
        unreadable.push(
          `  [${name}] ${miss.specifier}\n      named by ${miss.from}`
        );
      }
    }
  }
  return { violations, unreadable };
}

export function unreadableMessage(unreadable: string[]): string {
  return `These relative specifiers resolved to no TypeScript file, so the walk enqueued nothing and this guard reported clean over a subgraph it never read — the same silence that hid the .mjs/.cjs hole. Teach resolveRelativeSpecifier, or add the target to ALLOWED_UNRESOLVED_TARGETS if it is genuinely not TypeScript:\n${unreadable.join("\n")}`;
}

export function electronOnlyReferencesReachableFrom(
  entryPath: string
): GraphWalk {
  const entry = path.resolve(entryPath);
  const cameFrom = new Map<string, string | null>([[entry, null]]);
  const queue = [entry];
  const references: BannedReference[] = [];
  const unresolved: UnresolvedImport[] = [];

  while (queue.length > 0) {
    const file = queue.shift() as string;
    for (const specifier of evaluatedSpecifiersIn(parseTypeScriptFile(file))) {
      const banned = ELECTRON_ONLY_SPECIFIERS.find(
        (name) => specifier === name || specifier.startsWith(`${name}/`)
      );
      if (banned !== undefined) {
        references.push({ specifier, chain: chainTo(file, cameFrom) });
        continue;
      }
      if (!specifier.startsWith(".")) {
        continue;
      }
      const resolved = resolveRelativeSpecifier(file, specifier);
      if (resolved === undefined) {
        unresolved.push({
          specifier,
          from: path.relative(process.cwd(), file),
          target: path.relative(
            process.cwd(),
            path.resolve(path.dirname(file), specifier)
          ),
        });
        continue;
      }
      if (cameFrom.has(resolved)) {
        continue;
      }
      cameFrom.set(resolved, file);
      queue.push(resolved);
    }
  }
  return { references, unresolved };
}

function chainTo(file: string, cameFrom: Map<string, string | null>): string[] {
  const chain: string[] = [];
  let current: string | null | undefined = file;
  while (current !== null && current !== undefined) {
    chain.unshift(path.relative(process.cwd(), current));
    current = cameFrom.get(current);
  }
  return chain;
}

function evaluatedSpecifiersIn(source: ts.SourceFile): string[] {
  const specifiers: string[] = [];
  forEachNode(source, (node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      if (!isTypeOnlyImportClause(node.importClause)) {
        specifiers.push(node.moduleSpecifier.text);
      }
      return;
    }
    if (
      ts.isExportDeclaration(node) &&
      !node.isTypeOnly &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
      return;
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const [argument] = node.arguments;
      if (argument !== undefined && ts.isStringLiteralLike(argument)) {
        specifiers.push(argument.text);
      }
    }
  });
  return specifiers;
}

function isTypeOnlyImportClause(clause: ts.ImportClause | undefined): boolean {
  if (clause === undefined) {
    return false;
  }
  if (clause.isTypeOnly) {
    return true;
  }
  const bindings = clause.namedBindings;
  return (
    clause.name === undefined &&
    bindings !== undefined &&
    ts.isNamedImports(bindings) &&
    bindings.elements.every((element) => element.isTypeOnly)
  );
}

function resolveRelativeSpecifier(
  fromFile: string,
  specifier: string
): string | undefined {
  const base = path.resolve(path.dirname(fromFile), specifier);
  const match = SUFFIX_EXTENSIONS.find(([suffix]) => base.endsWith(suffix));
  const stem = match === undefined ? base : base.slice(0, -match[0].length);
  const extensions = match === undefined ? TS_EXTENSIONS : match[1];
  const candidates = [
    ...extensions.map((extension) => stem + extension),
    ...TS_EXTENSIONS.map((extension) => path.join(stem, `index${extension}`)),
  ];
  return candidates.find((candidate) => existsSync(candidate));
}
