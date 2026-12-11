import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";

const PNPM_STORE_RELATIVE = path.join("node_modules", ".pnpm");
const CLI_PACKAGE_NAME = "prisma";
const CLI_LINK_RELATIVE = path.join(
  "apps",
  "api",
  "node_modules",
  CLI_PACKAGE_NAME
);
const MAX_VISITED_PACKAGES = 500;

export const UNUSED_CLOSURE_LEAVES: ReadonlySet<string> = new Set([
  "@radix-ui/react-toggle",
  "@visx/curve",
  "@visx/event",
  "@visx/grid",
  "@visx/group",
  "@visx/responsive",
  "@visx/scale",
  "@visx/shape",
  "d3-array",
  "d3-shape",
  "elkjs",
  "@electric-sql/pglite",
  "@electric-sql/pglite-socket",
  "@electric-sql/pglite-tools",
  "@prisma/query-plan-executor",
  "@prisma/streams-local",
  "find-my-way",
  "foreground-child",
]);

export const PROBED_REQUIRED_DEV_DEPENDENCIES: readonly string[] = [
  "@prisma/get-platform",
  "pathe",
  "proper-lockfile",
  "std-env",
  "valibot",
  "zeptomatch",
  "get-port-please",
  "remeda",
];

type StorePackage = {
  entry: string;
  packageName: string;
};

function resolveStorePackage(
  storeDirectory: string,
  link: string,
  packageName: string
): StorePackage | null {
  let target: string;
  try {
    target = realpathSync(link);
  } catch {
    return null;
  }
  const suffix = path.join("node_modules", packageName);
  const relative = path.relative(storeDirectory, target);
  if (!relative.endsWith(`${path.sep}${suffix}`)) {
    return null;
  }
  const entry = relative.slice(0, -(suffix.length + 1));
  if (entry.startsWith("..") || entry.includes(path.sep)) {
    return null;
  }
  return { entry, packageName };
}

function readRuntimeDependencies(packageDirectory: string): string[] {
  try {
    const manifest = JSON.parse(
      readFileSync(path.join(packageDirectory, "package.json"), "utf8")
    ) as {
      dependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };
    return [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.optionalDependencies ?? {}),
    ];
  } catch {
    return [];
  }
}

export function prismaCliTracingIncludes(monorepoRoot: string): string[] {
  let storeDirectory: string;
  try {
    storeDirectory = realpathSync(path.join(monorepoRoot, PNPM_STORE_RELATIVE));
  } catch {
    return [];
  }
  const cli = resolveStorePackage(
    storeDirectory,
    path.join(monorepoRoot, CLI_LINK_RELATIVE),
    CLI_PACKAGE_NAME
  );
  if (!cli) {
    return [];
  }

  const globs: string[] = [];
  const visited = new Set<string>();
  const queue: StorePackage[] = [cli];

  while (queue.length > 0 && visited.size < MAX_VISITED_PACKAGES) {
    const storePackage = queue.shift();
    if (
      storePackage === undefined ||
      UNUSED_CLOSURE_LEAVES.has(storePackage.packageName)
    ) {
      continue;
    }
    const { entry, packageName } = storePackage;
    const id = `${entry}/${packageName}`;
    if (visited.has(id)) {
      continue;
    }
    visited.add(id);

    globs.push(
      `../../${PNPM_STORE_RELATIVE}/${entry}/node_modules/${packageName}/**`
    );
    const siblings = path.join(storeDirectory, entry, "node_modules");
    for (const dependency of readRuntimeDependencies(
      path.join(siblings, packageName)
    )) {
      const resolved = resolveStorePackage(
        storeDirectory,
        path.join(siblings, dependency),
        dependency
      );
      if (resolved) {
        queue.push(resolved);
      }
    }
  }

  return globs;
}
