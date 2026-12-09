import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript6";
import {
  collectForwardingWrappers,
  collectGateSites,
  FlagKeyOrigin,
  type ForwardingWrappers,
} from "./posthog-flag-gate-sites";
import {
  createModuleIndex,
  lineOf,
  literalText,
  type ModuleIndex,
  stripAssertions,
} from "./posthog-flag-module-index";
import { SERVER_FLAG_SOURCE_ROOTS } from "./posthog-flag-server-sites";
import { collectSourceFiles } from "./source-scanner";

export const WEB_FLAG_SOURCE_ROOTS: readonly string[] = [
  "apps/app",
  "packages/analytics",
  "packages/api/src",
  "packages/app",
  "packages/loops-api/src",
];

export const FLAG_SOURCE_ROOTS: readonly string[] = [
  ...WEB_FLAG_SOURCE_ROOTS,
  ...SERVER_FLAG_SOURCE_ROOTS,
];

export const FLAG_KEY_EXPORT_SUFFIX = "_FEATURE_FLAG_KEY";

export const FlagKeyShape = {
  Constant: "constant",
  KeyMap: "key-map",
  Literal: "literal",
} as const;
export type FlagKeyShape = (typeof FlagKeyShape)[keyof typeof FlagKeyShape];

export type FlagKeyDeclaration = {
  readonly key: string;
  readonly siteName: string;
  readonly file: string;
  readonly line: number;
  readonly shape: FlagKeyShape;
  readonly origin: FlagKeyOrigin;
};

export type FlagKeyResolutionFailure = {
  readonly siteName: string;
  readonly file: string;
  readonly line: number;
  readonly reason: string;
};

export type DeclaredFlagKeys = {
  readonly declarations: readonly FlagKeyDeclaration[];
  readonly failures: readonly FlagKeyResolutionFailure[];
  readonly scannedFiles: number;
  readonly emptyRoots: readonly string[];
};

export type SourceTree = {
  readonly files: readonly string[];
  readonly roots?: readonly string[];
  read(repoRelativePath: string): string | undefined;
};

export function createWorkingTreeSource(
  repoRoot: string,
  roots: readonly string[] = FLAG_SOURCE_ROOTS
): SourceTree {
  return {
    files: collectSourceFiles(repoRoot, roots),
    roots,
    read(repoRelativePath) {
      try {
        return readFileSync(join(repoRoot, repoRelativePath), "utf8");
      } catch {
        return undefined;
      }
    },
  };
}

export function createInMemorySource(
  sources: Readonly<Record<string, string>>
): SourceTree {
  return {
    files: Object.keys(sources),
    read: (path) => sources[path],
  };
}

export function scanFlagKeys(tree: SourceTree): DeclaredFlagKeys {
  const scanned = tree.files.filter(isScannedSourceFile);
  const index = createModuleIndex(tree.files, tree.read);
  const known = new Set(tree.files);

  const wrappers = new Map<string, ForwardingWrappers>();
  for (const file of scanned) {
    const facts = index.factsFor(file);
    if (facts !== undefined) {
      wrappers.set(file, collectForwardingWrappers(facts));
    }
  }

  const byKey = new Map<string, FlagKeyDeclaration>();
  const failures: FlagKeyResolutionFailure[] = [];

  for (const file of scanned) {
    const facts = index.factsFor(file);
    if (facts === undefined) {
      failures.push({
        siteName: file,
        file,
        line: 1,
        reason: "file could not be read",
      });
      continue;
    }
    collectSuffixConstants(index, facts.source, file, byKey, failures);
    collectSuffixExportSpecifiers(index, facts.source, file, byKey, failures);

    const found = collectGateSites(facts, known, wrappers);
    for (const failure of found.failures) {
      failures.push({ ...failure, file });
    }
    for (const gate of found.sites) {
      record(
        index,
        file,
        {
          siteName: gate.siteName,
          line: gate.line,
          shape: shapeOf(gate.expression),
          origin: gate.origin,
        },
        gate.expression,
        byKey,
        failures
      );
    }
  }

  return {
    declarations: [...byKey.values()],
    failures,
    scannedFiles: scanned.length,
    emptyRoots: rootsWithNoScannedFiles(tree, scanned),
  };
}

export function isScannedSourceFile(file: string): boolean {
  return !(
    NON_SHIPPED_PATH_SEGMENT.test(file) || NON_SHIPPED_FILE_SUFFIX.test(file)
  );
}

function rootsWithNoScannedFiles(
  tree: SourceTree,
  scanned: readonly string[]
): string[] {
  return (tree.roots ?? []).filter(
    (root) => !scanned.some((file) => file.startsWith(`${root}/`))
  );
}

function collectSuffixConstants(
  index: ModuleIndex,
  source: ts.SourceFile,
  file: string,
  byKey: Map<string, FlagKeyDeclaration>,
  failures: FlagKeyResolutionFailure[]
): void {
  for (const statement of source.statements) {
    if (!(ts.isVariableStatement(statement) && hasExportModifier(statement))) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      const name = ts.isIdentifier(declaration.name)
        ? declaration.name.text
        : undefined;
      if (
        name === undefined ||
        !name.endsWith(FLAG_KEY_EXPORT_SUFFIX) ||
        !declaration.initializer
      ) {
        continue;
      }
      record(
        index,
        file,
        {
          siteName: name,
          line: lineOf(source, declaration),
          shape: FlagKeyShape.Constant,
          origin: FlagKeyOrigin.Declaration,
        },
        declaration.initializer,
        byKey,
        failures
      );
    }
  }
}

function hasExportModifier(statement: ts.VariableStatement): boolean {
  return (
    statement.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
    ) === true
  );
}

function shapeOf(expression: ts.Expression): FlagKeyShape {
  const node = stripAssertions(expression);
  if (literalText(node) !== undefined) {
    return FlagKeyShape.Literal;
  }
  return ts.isPropertyAccessExpression(node)
    ? FlagKeyShape.KeyMap
    : FlagKeyShape.Constant;
}

function record(
  index: ModuleIndex,
  file: string,
  site: {
    siteName: string;
    line: number;
    shape: FlagKeyShape;
    origin: FlagKeyOrigin;
  },
  expression: ts.Expression,
  byKey: Map<string, FlagKeyDeclaration>,
  failures: FlagKeyResolutionFailure[]
): void {
  const resolved = index.resolve(file, expression);
  if (resolved.key === undefined) {
    failures.push({
      siteName: site.siteName,
      file,
      line: site.line,
      reason: resolved.reason,
    });
    return;
  }
  if (!byKey.has(resolved.key)) {
    byKey.set(resolved.key, { key: resolved.key, ...site, file });
  }
}

const NON_SHIPPED_PATH_SEGMENT =
  /(^|\/)(__tests__|__mocks__|__fixtures__|e2e|test|tests|testing)(\/|$)/;
const NON_SHIPPED_FILE_SUFFIX =
  /\.(test|test-db|spec|stories|bench)\.[cm]?[jt]sx?$/;

function collectSuffixExportSpecifiers(
  index: ModuleIndex,
  source: ts.SourceFile,
  file: string,
  byKey: Map<string, FlagKeyDeclaration>,
  failures: FlagKeyResolutionFailure[]
): void {
  for (const statement of source.statements) {
    if (!(ts.isExportDeclaration(statement) && !statement.isTypeOnly)) {
      continue;
    }
    const clause = statement.exportClause;
    if (!(clause && ts.isNamedExports(clause))) {
      continue;
    }
    for (const element of clause.elements) {
      recordSuffixSpecifier(index, source, file, statement, element, {
        byKey,
        failures,
      });
    }
  }
}

function recordSuffixSpecifier(
  index: ModuleIndex,
  source: ts.SourceFile,
  file: string,
  statement: ts.ExportDeclaration,
  element: ts.ExportSpecifier,
  sink: {
    byKey: Map<string, FlagKeyDeclaration>;
    failures: FlagKeyResolutionFailure[];
  }
): void {
  const shippedName = element.name.text;
  if (element.isTypeOnly || !shippedName.endsWith(FLAG_KEY_EXPORT_SUFFIX)) {
    return;
  }
  const target =
    statement.moduleSpecifier === undefined
      ? (element.propertyName ?? element.name)
      : element.name;
  record(
    index,
    file,
    {
      siteName: shippedName,
      line: lineOf(source, element),
      shape: FlagKeyShape.Constant,
      origin: FlagKeyOrigin.Declaration,
    },
    target,
    sink.byKey,
    sink.failures
  );
}
