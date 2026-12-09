import { type Dirent, existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript6";
import {
  createGitIgnorePredicate,
  type GitIgnorePredicate,
} from "./git-ignored-paths";
import type { GuardClass, GuardTier } from "./guard-policy";
import { rulesAdmittedByText } from "./source-text-hint";

export type SourceViolation = {
  file: string;
  line: number;
  rule: string;
  fingerprint: string;
  message: string;
};

export type ReportInput = {
  node: ts.Node;
  pos?: number;
  fingerprint: string;
  message: string;
};

export type RuleContext = {
  sourceFile: ts.SourceFile;
  file: string;
  report(input: ReportInput): void;
};

export type FileSetReportInput = {
  file: string;
  line?: number;
  fingerprint: string;
  message: string;
};

export type FileSetContext = {
  files: readonly string[];
  repoRoot: string;
  report(input: FileSetReportInput): void;
};

export const FileSetState = {
  FromFileSet: "from-file-set",
  AccumulatedByCheck: "accumulated-by-check",
} as const;
export type FileSetState = (typeof FileSetState)[keyof typeof FileSetState];

type SourceRuleFileSetHook =
  | { checkFileSet?: never; fileSetState?: never }
  | {
      checkFileSet(context: FileSetContext): void;
      fileSetState: typeof FileSetState.FromFileSet;
    }
  | {
      checkFileSet(context: FileSetContext): void;
      fileSetState: typeof FileSetState.AccumulatedByCheck;
      textHint?: never;
    };

export type SourceRule = SourceRuleCore & SourceRuleFileSetHook;

type SourceRuleCore = {
  id: string;
  contract: string;
  guardClass: GuardClass;
  guardTier: GuardTier;
  advisory?: true;
  appliesTo(file: string, repoRoot: string): boolean;
  check(context: RuleContext): void;
  textHint?(text: string, file: string): boolean;
  preflight?(repoRoot: string): void;
};

export type RunSourceRulesOptions = {
  roots: readonly string[];
};

export const IGNORED_DIRECTORIES: ReadonlySet<string> = new Set([
  ".git",
  ".next",
  ".stryker-tmp",
  ".turbo",
  ".vercel",
  "coverage",
  "generated",
  "node_modules",
  "playwright-report",
  "storybook-static",
  "test-results",
]);

export const BUILD_OUTPUT_DIRECTORIES: ReadonlySet<string> = new Set([
  "build",
  "dist",
  "out",
]);

const SOURCE_FILE_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
] as const;
const DECLARATION_FILE_EXTENSIONS = [".d.ts", ".d.mts", ".d.cts"] as const;

export function collectSourceFiles(
  repoRoot: string,
  roots: readonly string[],
  isGitIgnoredOverride?: GitIgnorePredicate
): string[] {
  const isGitIgnored =
    isGitIgnoredOverride ?? createGitIgnorePredicate(repoRoot);
  return roots
    .flatMap((root) =>
      walkDirectory(repoRoot, join(repoRoot, root), true, isGitIgnored)
    )
    .sort();
}

export function parseSourceFile(repoRoot: string, file: string): ts.SourceFile {
  return parseSourceText(file, readFileSync(join(repoRoot, file), "utf8"));
}

export function runSourceRules(
  repoRoot: string,
  rules: readonly SourceRule[],
  options: RunSourceRulesOptions
): SourceViolation[] {
  const violations: SourceViolation[] = [];
  const files = collectSourceFiles(repoRoot, options.roots);

  runPreflight(repoRoot, rules);
  checkFiles(repoRoot, files, rules, violations);
  runFileSetRules(repoRoot, files, rules, violations);

  return violations;
}

export function formatSourceViolations(
  violations: readonly SourceViolation[],
  rules: readonly SourceRule[]
): string {
  const byRule = new Map<string, SourceViolation[]>();
  for (const violation of violations) {
    const bucket = byRule.get(violation.rule) ?? [];
    bucket.push(violation);
    byRule.set(violation.rule, bucket);
  }

  return [...byRule.entries()]
    .map(([ruleId, ruleViolations]) =>
      formatRuleBlock(ruleId, ruleViolations, rules)
    )
    .join("\n\n");
}

function formatRuleBlock(
  ruleId: string,
  violations: readonly SourceViolation[],
  rules: readonly SourceRule[]
): string {
  const contract = rules.find((rule) => rule.id === ruleId)?.contract ?? "";
  const lines = violations.map(
    (violation) =>
      `  ${violation.file}:${violation.line}  ${violation.message}\n` +
      `    fingerprint: ${violation.fingerprint}`
  );
  return `[${ruleId}] ${violations.length} violation(s)\n${lines.join("\n")}\n  → ${contract}`;
}

function createRuleContext(
  sourceFile: ts.SourceFile,
  file: string,
  rule: SourceRule,
  sink: SourceViolation[]
): RuleContext {
  return {
    sourceFile,
    file,
    report(input: ReportInput): void {
      sink.push({
        file,
        line:
          sourceFile.getLineAndCharacterOfPosition(
            input.pos ?? input.node.getStart(sourceFile)
          ).line + 1,
        rule: rule.id,
        fingerprint: input.fingerprint,
        message: input.message,
      });
    },
  };
}

function walkDirectory(
  repoRoot: string,
  directory: string,
  atWalkRoot: boolean,
  isGitIgnored: GitIgnorePredicate
): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (isMissingDirectoryError(error)) {
      return [];
    }
    throw error;
  }

  return entries.flatMap((entry) => {
    if (isIgnoredDirectoryName(directory, entry.name, atWalkRoot)) {
      return [];
    }
    const path = join(directory, entry.name);
    const relativePath = toRepoRelativePosix(repoRoot, path);
    if (isGitIgnored(relativePath)) {
      return [];
    }
    if (entry.isDirectory()) {
      return isNestedCheckout(path)
        ? []
        : walkDirectory(repoRoot, path, false, isGitIgnored);
    }
    return entry.isFile() && isScannedSourceFile(path) ? [relativePath] : [];
  });
}

function isNestedCheckout(directory: string): boolean {
  return existsSync(join(directory, ".git"));
}

function isIgnoredDirectoryName(
  parentDirectory: string,
  name: string,
  atWalkRoot: boolean
): boolean {
  if (IGNORED_DIRECTORIES.has(name)) {
    return true;
  }
  if (!BUILD_OUTPUT_DIRECTORIES.has(name)) {
    return false;
  }
  return atWalkRoot || existsSync(join(parentDirectory, "package.json"));
}

function isMissingDirectoryError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

export function isScannedSourceFile(path: string): boolean {
  return (
    SOURCE_FILE_EXTENSIONS.some((extension) => path.endsWith(extension)) &&
    !isDeclarationFile(path)
  );
}

function toRepoRelativePosix(repoRoot: string, path: string): string {
  return relative(repoRoot, path).split(sep).join("/");
}

export function isDeclarationFile(path: string): boolean {
  return DECLARATION_FILE_EXTENSIONS.some((extension) =>
    path.endsWith(extension)
  );
}

export function forEachNode(
  node: ts.Node,
  callback: (node: ts.Node) => void
): void {
  callback(node);
  node.forEachChild((child) => {
    forEachNode(child, callback);
  });
}

export function scriptKindFor(file: string): ts.ScriptKind {
  return file.endsWith(".tsx") || file.endsWith(".jsx")
    ? ts.ScriptKind.TSX
    : ts.ScriptKind.TS;
}

function createFileSetContext(
  repoRoot: string,
  files: readonly string[],
  rule: SourceRule,
  sink: SourceViolation[]
): FileSetContext {
  return {
    files,
    repoRoot,
    report(input: FileSetReportInput): void {
      sink.push({
        file: input.file,
        line: input.line ?? 1,
        rule: rule.id,
        fingerprint: input.fingerprint,
        message: input.message,
      });
    },
  };
}

export function runPreflight(
  repoRoot: string,
  rules: readonly SourceRule[]
): void {
  for (const rule of rules) {
    rule.preflight?.(repoRoot);
  }
}

export function checkFile(
  repoRoot: string,
  file: string,
  rules: readonly SourceRule[],
  sink: SourceViolation[]
): void {
  const applicable = rules.filter((rule) => rule.appliesTo(file, repoRoot));
  if (applicable.length === 0) {
    return;
  }

  const text = readFileSync(join(repoRoot, file), "utf8");
  const admitted = rulesAdmittedByText(applicable, text, file);
  if (admitted.length === 0) {
    return;
  }

  const sourceFile = parseSourceText(file, text);
  for (const rule of admitted) {
    rule.check(createRuleContext(sourceFile, file, rule, sink));
  }
}

export function checkFiles(
  repoRoot: string,
  files: readonly string[],
  rules: readonly SourceRule[],
  sink: SourceViolation[]
): void {
  for (const file of files) {
    checkFile(repoRoot, file, rules, sink);
  }
}

export function isShardableRule(rule: SourceRule): boolean {
  return rule.fileSetState !== FileSetState.AccumulatedByCheck;
}

export function runFileSetRules(
  repoRoot: string,
  files: readonly string[],
  rules: readonly SourceRule[],
  sink: SourceViolation[]
): void {
  for (const rule of rules) {
    rule.checkFileSet?.(createFileSetContext(repoRoot, files, rule, sink));
  }
}

export function parseSourceText(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    false,
    scriptKindFor(file)
  );
}
