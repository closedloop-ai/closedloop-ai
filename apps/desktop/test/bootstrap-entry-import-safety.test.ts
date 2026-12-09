import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { SourceFile } from "typescript6";
import {
  createSourceFile,
  forEachChild,
  isExportDeclaration,
  isImportDeclaration,
  isStringLiteral,
  ScriptKind,
  ScriptTarget,
} from "typescript6";
import { test } from "vitest";
import { findDependencyCruiserManifest } from "../scripts/assert-supported-node.mjs";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(testDir, "..");
const BOOTSTRAP_ENTRY = "src/main/index.ts";

const FORBIDDEN_REACHABLE_SUBSTRINGS = [
  "app-otel-runtime",
  "@opentelemetry",
  "socket.io-client",
  "cloud-socket",
  "relay",
  "datadog",
  "posthog",
  "observability",
  "telemetry-service",
  "prisma",
  "otlp",
  "collectors/",
  "database/",
];

const FORBIDDEN_CORE_MODULES = new Set([
  "fs",
  "fs/promises",
  "http",
  "https",
  "net",
  "tls",
  "dgram",
  "dns",
  "child_process",
  "worker_threads",
  "cluster",
  "inspector",
]);

const NODE_PROTOCOL_PREFIX = /^node:/;
const JS_EXTENSION = /\.js$/;

type ModuleReader = (repoRelativePath: string) => string | undefined;

test("the bootstrap entry reaches no OTel runtime, transport, or vendor SDK", () => {
  const reached = collectReachableSpecifiers(
    BOOTSTRAP_ENTRY,
    readDesktopModule
  );

  const offenders = [...reached].filter((specifier) =>
    FORBIDDEN_REACHABLE_SUBSTRINGS.some((forbidden) =>
      specifier.includes(forbidden)
    )
  );

  assert.deepEqual(
    offenders,
    [],
    `${BOOTSTRAP_ENTRY} must stay import-safe; these are reachable from it: ${offenders.join(", ")}`
  );
  assert.ok(
    [...reached].some((specifier) => specifier.includes("exception-sanitizer")),
    `expected the walk to reach the sanitizer; reached: ${[...reached].join(", ")}`
  );
});

test("the bootstrap entry reaches no filesystem, network, or spawn builtin", () => {
  const reached = collectReachableSpecifiers(
    BOOTSTRAP_ENTRY,
    readDesktopModule
  );

  const offenders = [...reached].filter((specifier) =>
    FORBIDDEN_CORE_MODULES.has(specifier.replace(NODE_PROTOCOL_PREFIX, ""))
  );

  assert.deepEqual(
    offenders,
    [],
    `${BOOTSTRAP_ENTRY} must not reach raw I/O; found: ${offenders.join(", ")}`
  );
});

test("the walk catches a heavy import added TRANSITIVELY, not just at the entry", () => {
  const modules: Record<string, string> = {
    "src/main/index.ts": 'import { a } from "./lifecycle/handlers.js";',
    "src/main/lifecycle/handlers.ts":
      'import { b } from "../telemetry/bridge.js";',
    "src/main/telemetry/bridge.ts":
      'import { trace } from "@opentelemetry/api";',
  };
  const reached = collectReachableSpecifiers(
    "src/main/index.ts",
    (modulePath) => modules[modulePath]
  );

  assert.ok(
    [...reached].some((specifier) => specifier.includes("@opentelemetry")),
    `the walk must follow past the first hop; reached: ${[...reached].join(", ")}`
  );
});

test("a type-only edge is not a value edge", () => {
  const modules: Record<string, string> = {
    "src/main/index.ts": 'import { a } from "./bridge.js";',
    "src/main/bridge.ts": [
      'import type { DesktopOtelRuntime } from "./telemetry/app-otel-runtime.js";',
      'import { SOME_CONSTANT } from "./contract.js";',
      "export type Held = DesktopOtelRuntime;",
      "export const a = SOME_CONSTANT;",
    ].join("\n"),
    "src/main/contract.ts": "export const SOME_CONSTANT = 1;",
  };
  const reached = collectReachableSpecifiers(
    "src/main/index.ts",
    (modulePath) => modules[modulePath]
  );

  assert.ok(
    ![...reached].some((specifier) => specifier.includes("app-otel-runtime")),
    "a type-only import must not count as reaching the runtime"
  );
  assert.ok(
    [...reached].some((specifier) => specifier.includes("contract")),
    "the value import beside it must still be followed"
  );
});

const MINIMUM_GATHERED_MODULES = 800;

type DependencyCruiserMeta = { scannableExtensions: string[] };
type GatherOptions = {
  baseDir: string;
  extraExtensionsToScan: string[];
  exclude: unknown;
  doNotFollow: unknown;
};
type GatherInitialSources = (
  filesDirectoriesAndGlobs: string[],
  options: GatherOptions
) => string[];
type BoundaryConfig = { options: { exclude: unknown; doNotFollow: unknown } };

test("the boundary gate can see TypeScript at all", async () => {
  const { scannableExtensions } =
    await importDependencyCruiserInternal<DependencyCruiserMeta>(
      "src/extract/transpile/meta.mjs"
    );
  assert.ok(
    scannableExtensions.includes(".ts"),
    `dependency-cruiser will not scan .ts files (scannableExtensions = ${scannableExtensions.join(" ")}), so every rule in dependency-cruiser.config.cjs passes vacuously`
  );
});

test("the boundary gate gathers a non-zero number of modules from src", async () => {
  const { default: gatherInitialSources } =
    await importDependencyCruiserInternal<{
      default: GatherInitialSources;
    }>("src/extract/gather-initial-sources.mjs");
  const { options } = await importBoundaryConfig();
  const gathered = gatherInitialSources(["src"], {
    baseDir: desktopRoot,
    extraExtensionsToScan: [],
    exclude: options.exclude,
    doNotFollow: options.doNotFollow,
  });
  assert.ok(
    gathered.length >= MINIMUM_GATHERED_MODULES,
    `the boundary gate gathered ${gathered.length} files from src (floor ${MINIMUM_GATHERED_MODULES}) — a cruise this small enforces nothing, whatever its exit code`
  );
});

function readDesktopModule(repoRelativePath: string): string | undefined {
  const absolute = path.join(desktopRoot, repoRelativePath);
  if (!existsSync(absolute)) {
    return undefined;
  }
  return readFileSync(absolute, "utf8");
}

function collectReachableSpecifiers(
  entry: string,
  readModule: ModuleReader
): Set<string> {
  const reached = new Set<string>();
  const visited = new Set<string>();
  const queue = [entry];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current)) {
      continue;
    }
    visited.add(current);
    const source = readModule(current);
    if (source === undefined) {
      continue;
    }
    for (const specifier of collectValueImportSpecifiers(current, source)) {
      reached.add(specifier);
      const resolved = resolveRelativeSpecifier(current, specifier, readModule);
      if (resolved) {
        reached.add(resolved);
        queue.push(resolved);
      }
    }
  }

  return reached;
}

function collectValueImportSpecifiers(
  modulePath: string,
  source: string
): string[] {
  const sourceFile: SourceFile = createSourceFile(
    modulePath,
    source,
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
  const specifiers: string[] = [];
  const visit = (node: Parameters<typeof forEachChild>[0]): void => {
    if (
      isImportDeclaration(node) &&
      isStringLiteral(node.moduleSpecifier) &&
      !node.importClause?.isTypeOnly
    ) {
      specifiers.push(node.moduleSpecifier.text);
    }
    if (
      isExportDeclaration(node) &&
      !node.isTypeOnly &&
      node.moduleSpecifier &&
      isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    }
    forEachChild(node, visit);
  };
  visit(sourceFile);
  return specifiers;
}

function resolveRelativeSpecifier(
  fromModule: string,
  specifier: string,
  readModule: ModuleReader
): string | undefined {
  if (!specifier.startsWith(".")) {
    return undefined;
  }
  const joined = path.join(path.dirname(fromModule), specifier);
  const candidates = [
    joined.replace(JS_EXTENSION, ".ts"),
    joined.replace(JS_EXTENSION, ".tsx"),
    `${joined}.ts`,
    path.join(joined, "index.ts"),
  ];
  return candidates.find((candidate) => readModule(candidate) !== undefined);
}

async function importDependencyCruiserInternal<T>(
  packageRelativePath: string
): Promise<T> {
  const manifestPath = findDependencyCruiserManifest(desktopRoot);
  if (!manifestPath) {
    throw new Error("dependency-cruiser is not installed under apps/desktop");
  }
  const modulePath = path.join(path.dirname(manifestPath), packageRelativePath);
  return await import(pathToFileURL(modulePath).href);
}

async function importBoundaryConfig(): Promise<BoundaryConfig> {
  const configPath = path.join(
    desktopRoot,
    "scripts",
    "dependency-cruiser.config.cjs"
  );
  return (await import(pathToFileURL(configPath).href)).default;
}
