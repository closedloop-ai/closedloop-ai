import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript6";
import { beforeAll, describe, expect, it } from "vitest";

const API_ROOT = resolve(import.meta.dirname, "../..");
const SCHEDULER_MODULE = resolve(API_ROOT, "lib/dev-cron-scheduler.ts");
const RELATIVE_SPECIFIER = /^\.\.?\//;
const APP_ALIAS_PREFIX = "@/";
const CANDIDATE_SUFFIXES = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

function isInAppSpecifier(specifier: string): boolean {
  return (
    RELATIVE_SPECIFIER.test(specifier) || specifier.startsWith(APP_ALIAS_PREFIX)
  );
}

function resolveModule(fromFile: string, specifier: string): string | null {
  const base = specifier.startsWith(APP_ALIAS_PREFIX)
    ? join(API_ROOT, specifier.slice(APP_ALIAS_PREFIX.length))
    : join(dirname(fromFile), specifier);
  for (const suffix of CANDIDATE_SUFFIXES) {
    const candidate = `${base}${suffix}`;
    if (
      (candidate.endsWith(".ts") || candidate.endsWith(".tsx")) &&
      existsSync(candidate)
    ) {
      return candidate;
    }
  }
  return null;
}

function inAppSpecifiersOf(file: string): string[] {
  const memoised = specifiersByFile.get(file);
  if (memoised !== undefined) {
    return memoised;
  }
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    false
  );
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const isModuleRef =
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier);
    if (isModuleRef) {
      const specifier = (
        (node as ts.ImportDeclaration | ts.ExportDeclaration)
          .moduleSpecifier as ts.StringLiteral
      ).text;
      if (isInAppSpecifier(specifier)) {
        found.push(specifier);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  specifiersByFile.set(file, found);
  return found;
}

function reachableFrom(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop();
    if (file === undefined || seen.has(file)) {
      continue;
    }
    seen.add(file);
    for (const specifier of inAppSpecifiersOf(file)) {
      const target = resolveModule(file, specifier);
      if (target !== null && !seen.has(target)) {
        queue.push(target);
      }
    }
  }
  return seen;
}

describe("the dev cron scheduler is absent from the production import graph", () => {
  let graphs: EntryGraphs;

  beforeAll(() => {
    graphs = {
      development: reachableFrom(resolve(API_ROOT, "server-dev.ts")),
      production: reachableFrom(resolve(API_ROOT, "server.ts")),
    };
  }, GRAPH_BUILD_TIMEOUT_MS);

  it("is unreachable from server.ts, the production entrypoint", () => {
    expect(
      [...graphs.production].map((file) => relative(API_ROOT, file))
    ).not.toContain(relative(API_ROOT, SCHEDULER_MODULE));
  });

  it("IS reachable from server-dev.ts, so the split is real and not just absent", () => {
    expect(graphs.development.has(SCHEDULER_MODULE)).toBe(true);
  });

  it("keeps the two entrypoints wired to the commands that run them", () => {
    const scripts = JSON.parse(
      readFileSync(resolve(API_ROOT, "package.json"), "utf8")
    ).scripts as Record<string, string>;

    expect(scripts["server:start"]).toContain("server.ts");
    expect(scripts["server:start"]).not.toContain("server-dev.ts");
    expect(scripts["server:dev"]).toContain("server-dev.ts");
    expect(scripts.start).toContain("server:start");
    expect(scripts.start).not.toContain("server:dev");
  });

  it("keeps the production container on the entrypoint without the import", () => {
    const cmd = readFileSync(resolve(API_ROOT, "Dockerfile"), "utf8")
      .split("\n")
      .filter((line) => line.startsWith("CMD "))
      .at(-1);

    expect(cmd).toContain('"server.ts"');
    expect(cmd).not.toContain("server-dev.ts");
  });

  it("shares one bootstrap, so the dev entrypoint cannot drift from production", () => {
    const bootstrap = resolve(API_ROOT, "lib/start-api-server.ts");

    expect(graphs.production.has(bootstrap)).toBe(true);
    expect(graphs.development.has(bootstrap)).toBe(true);
  });
});

type EntryGraphs = {
  development: Set<string>;
  production: Set<string>;
};

const specifiersByFile = new Map<string, string[]>();

/**
 * Budget for the one graph build, pinned rather than left on Vitest's generic
 * 10s hook default.
 *
 * Parsing every module reachable from the two entrypoints is real work with a
 * known cost, not a wait on anything: it measures well under a second cold locally,
 * and this file has run up to ~13x
 * slower inside the coverage lane, where `apps/api` shares an 8-core runner
 * with a second package's whole suite. 30s is ~4x that worst observed cost.
 *
 * It is a bound, not a licence. The five cases keep Vitest's 5s default, and
 * they now assert against an already-built graph, so a case that exceeds 5s is
 * once again a real signal rather than this walk being charged to whichever
 * test happened to run first (ISS-9275).
 */
const GRAPH_BUILD_TIMEOUT_MS = 30_000;
