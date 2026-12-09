import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { PRISMA_CLI_ENTRY_ENV } from "@repo/database/scripts/prisma-cli";
import { log } from "@repo/observability/log";

export type LayoutProbe = {
  exists: (candidate: string) => boolean;
  listDir: (candidate: string) => string[];
};

export type MigrateRuntimeLayout = {
  root: string;
  configDir: string;
  cliEntry: string;
  esmResolverEntry: string;
  migrationsDir: string;
  schemaEngineBinary: string | null;
  modulePaths: string[];
};

export type MigrateRuntimeLayoutResult =
  | { ok: true; layout: MigrateRuntimeLayout }
  | { ok: false; reason: string; rootsTried: string[] };

const DATABASE_PACKAGE_RELATIVE = path.join("packages", "database");
const RUNTIME_CONFIG_RELATIVE = path.join(
  DATABASE_PACKAGE_RELATIVE,
  "prisma-runtime"
);
const RUNTIME_CONFIG_FILE = "prisma.config.mjs";
const ESM_RESOLVER_FILE = "esm-store-resolver.mjs";
const PRISMA_RELATIVE = path.join(DATABASE_PACKAGE_RELATIVE, "prisma");
const SCHEMA_RELATIVE = path.join(PRISMA_RELATIVE, "schema.prisma");
const MIGRATIONS_RELATIVE = path.join(PRISMA_RELATIVE, "migrations");
const CLI_PACKAGE_NAME = "prisma";
const CLI_ENTRY_RELATIVE = path.join("build", "index.js");
const ENGINES_PACKAGE_NAME = "@prisma/engines";
const SCHEMA_ENGINE_PREFIX = "schema-engine-";
const MAX_ROOT_DEPTH = 6;

const defaultProbe: LayoutProbe = {
  exists: (candidate) => existsSync(candidate),
  listDir: (candidate) => {
    try {
      return readdirSync(candidate);
    } catch {
      return [];
    }
  },
};

export function candidateRoots(workingDirectory: string): string[] {
  const roots: string[] = [];
  let current = workingDirectory;
  for (let depth = 0; depth < MAX_ROOT_DEPTH; depth += 1) {
    roots.push(current);
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return roots;
}

function packageDirCandidates(
  root: string,
  packageName: string,
  probe: LayoutProbe
): string[] {
  const packageSegments = packageName.split("/");
  const nodeModules = path.join(root, "node_modules");
  const storeDirectory = path.join(nodeModules, ".pnpm");
  const storePrefix = `${packageName.replace("/", "+")}@`;
  const storeDirs = probe
    .listDir(storeDirectory)
    .filter((entry) => entry.startsWith(storePrefix))
    .map((entry) =>
      path.join(storeDirectory, entry, "node_modules", ...packageSegments)
    );
  return [
    ...storeDirs,
    path.join(nodeModules, ...packageSegments),
    path.join(root, "apps", "api", "node_modules", ...packageSegments),
    path.join(
      root,
      DATABASE_PACKAGE_RELATIVE,
      "node_modules",
      ...packageSegments
    ),
  ];
}

function findCliEntry(root: string, probe: LayoutProbe): string | null {
  for (const packageDir of packageDirCandidates(
    root,
    CLI_PACKAGE_NAME,
    probe
  )) {
    const entry = path.join(packageDir, CLI_ENTRY_RELATIVE);
    if (probe.exists(entry)) {
      return entry;
    }
  }
  return null;
}

function storeEntryVersion(candidate: string): string | null {
  const segments = candidate.split(path.sep);
  const storeIndex = segments.indexOf(".pnpm");
  const entry = storeIndex === -1 ? undefined : segments[storeIndex + 1];
  if (!entry) {
    return null;
  }
  const versionIndex = entry.indexOf("@", 1);
  if (versionIndex === -1) {
    return null;
  }
  return entry.slice(versionIndex + 1).split("_")[0] ?? null;
}

function findSchemaEngineBinary(
  root: string,
  probe: LayoutProbe,
  cliEntry: string
): string | null {
  const cliVersion = storeEntryVersion(cliEntry);
  const candidates = packageDirCandidates(root, ENGINES_PACKAGE_NAME, probe);
  const ordered = [
    ...candidates.filter(
      (candidate) =>
        cliVersion !== null && storeEntryVersion(candidate) === cliVersion
    ),
    ...candidates.filter(
      (candidate) =>
        cliVersion === null || storeEntryVersion(candidate) !== cliVersion
    ),
  ];

  for (const engineDir of ordered) {
    const binary = probe
      .listDir(engineDir)
      .find((entry) => entry.startsWith(SCHEMA_ENGINE_PREFIX));
    if (binary) {
      return path.join(engineDir, binary);
    }
  }
  return null;
}

function collectModulePaths(
  root: string,
  probe: LayoutProbe,
  cliEntry: string,
  env: Partial<NodeJS.ProcessEnv>
): string[] {
  const nodeModules = path.join(root, "node_modules");
  const storeDirectory = path.join(nodeModules, ".pnpm");
  const entries = probe.listDir(storeDirectory);
  const cliVersion = storeEntryVersion(cliEntry);
  const matchesCli = (entry: string): boolean =>
    cliVersion !== null &&
    (entry.startsWith("prisma@") || entry.startsWith("@prisma+")) &&
    storeEntryVersion(path.join(storeDirectory, entry)) === cliVersion;
  const ordered = cliFirstOrderingEnabled(env)
    ? [...entries.filter(matchesCli), ...entries.filter((e) => !matchesCli(e))]
    : entries;
  const storePaths = ordered.map((entry) =>
    path.join(storeDirectory, entry, "node_modules")
  );
  return [...storePaths, nodeModules];
}

function readCliEntryOverride(env: Partial<NodeJS.ProcessEnv>): string | null {
  const override = env[PRISMA_CLI_ENTRY_ENV]?.trim();
  return override ? override : null;
}

export const PRISMA_NODE_PATH_CLI_FIRST_ENV = "PRISMA_NODE_PATH_CLI_FIRST";

const DISABLE_VALUES = new Set(["0", "false", "off", "no"]);

function cliFirstOrderingEnabled(env: Partial<NodeJS.ProcessEnv>): boolean {
  const raw = env[PRISMA_NODE_PATH_CLI_FIRST_ENV]?.trim();
  if (raw === undefined || raw === "") {
    return true;
  }
  if (DISABLE_VALUES.has(raw.toLowerCase())) {
    log.info("[prisma-runtime-layout] CLI-first NODE_PATH ordering DISABLED", {
      [PRISMA_NODE_PATH_CLI_FIRST_ENV]: raw,
    });
    return false;
  }
  log.warn(
    "[prisma-runtime-layout] Unrecognised value; CLI-first ordering stays ON",
    {
      [PRISMA_NODE_PATH_CLI_FIRST_ENV]: raw,
      accepted: [...DISABLE_VALUES],
    }
  );
  return true;
}

function resolveForRoot(
  root: string,
  probe: LayoutProbe,
  overrideCliEntry: string | null,
  env: Partial<NodeJS.ProcessEnv>
): MigrateRuntimeLayout | null {
  const configDir = path.join(root, RUNTIME_CONFIG_RELATIVE);
  const esmResolverEntry = path.join(configDir, ESM_RESOLVER_FILE);
  const migrationsDir = path.join(root, MIGRATIONS_RELATIVE);
  const hasConfig = probe.exists(path.join(configDir, RUNTIME_CONFIG_FILE));
  const hasResolver = probe.exists(esmResolverEntry);
  const hasSchema = probe.exists(path.join(root, SCHEMA_RELATIVE));
  const hasMigrations = probe.exists(migrationsDir);
  if (!(hasConfig && hasResolver && hasSchema && hasMigrations)) {
    return null;
  }

  const cliEntry = overrideCliEntry ?? findCliEntry(root, probe);
  if (!cliEntry) {
    return null;
  }

  return {
    root,
    configDir,
    esmResolverEntry,
    migrationsDir,
    cliEntry,
    schemaEngineBinary: findSchemaEngineBinary(root, probe, cliEntry),
    modulePaths: collectModulePaths(root, probe, cliEntry, env),
  };
}

export function resolveMigrateRuntimeLayout(
  workingDirectory: string,
  probe: LayoutProbe = defaultProbe,
  env: Partial<NodeJS.ProcessEnv> = process.env
): MigrateRuntimeLayoutResult {
  const rootsTried = candidateRoots(workingDirectory);
  const overrideCliEntry = readCliEntryOverride(env);
  if (overrideCliEntry && !probe.exists(overrideCliEntry)) {
    return {
      ok: false,
      reason:
        `${PRISMA_CLI_ENTRY_ENV} names "${overrideCliEntry}", which is not present. ` +
        "Unset it to use the bundled Prisma CLI entrypoint.",
      rootsTried,
    };
  }

  for (const root of rootsTried) {
    const layout = resolveForRoot(root, probe, overrideCliEntry, env);
    if (layout) {
      return { ok: true, layout };
    }
  }
  return {
    ok: false,
    reason:
      `Could not locate the bundled Prisma CLI entrypoint (${CLI_PACKAGE_NAME}/${CLI_ENTRY_RELATIVE}), runtime config, ESM store resolver, schema and migrations directory. ` +
      "Check outputFileTracingIncludes for this route.",
    rootsTried,
  };
}

export function applyMigrateRuntimeLayout(
  layout: MigrateRuntimeLayout,
  proc: Pick<NodeJS.Process, "env"> = process
): void {
  proc.env[PRISMA_CLI_ENTRY_ENV] = layout.cliEntry;

  if (layout.modulePaths.length > 0) {
    proc.env.NODE_PATH = mergeNodePathEntries(
      layout.modulePaths,
      proc.env.NODE_PATH
    );
  }

  if (layout.schemaEngineBinary && !proc.env.PRISMA_SCHEMA_ENGINE_BINARY) {
    proc.env.PRISMA_SCHEMA_ENGINE_BINARY = layout.schemaEngineBinary;
  }
}

function mergeNodePathEntries(
  modulePaths: string[],
  inherited: string | undefined
): string {
  const storeDirs = new Set(modulePaths);
  const preserved = (inherited ?? "")
    .split(path.delimiter)
    .filter((entry) => entry.length > 0 && !storeDirs.has(entry));
  return [...modulePaths, ...preserved].join(path.delimiter);
}
