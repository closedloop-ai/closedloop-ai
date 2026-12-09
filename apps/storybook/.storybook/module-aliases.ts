import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const TELEMETRY_CONTRACT_ROOT_MODULES = [
  "app",
  "app-exception-origin",
  "collector-tail-sampling-policy",
  "ipc",
  "permission",
  "sync",
] as const;

const TELEMETRY_CONTRACT_SRC_MODULES = [
  "attributes",
  "emit",
  "gen-ai",
  "resource",
  "schema-name",
  "schema-shape",
  "span",
  "test-fixtures",
  "validate",
] as const;

/**
 * @param repoRoot Absolute path to the monorepo root.
 */
export function storybookModuleAliases(
  repoRoot: string
): Record<string, string> {
  const telemetryContractPath = join(
    repoRoot,
    "packages",
    "telemetry-contract"
  );
  const aliases: Record<string, string> = {
    "@repo/api": join(repoRoot, "packages", "api"),
    // This edition publishes loops-api and shared-platform as built
    // @closedloop-ai packages, so workspaceExportAliases skips them; their
    // @repo spelling reads source.
    "@repo/loops-api": join(repoRoot, "packages", "loops-api", "src"),
    "@repo/shared-platform": join(
      repoRoot,
      "packages",
      "shared-platform",
      "src"
    ),
    "@": join(repoRoot, "apps", "app"),
  };

  for (const moduleName of TELEMETRY_CONTRACT_ROOT_MODULES) {
    aliases[`@closedloop-ai/telemetry-contract/${moduleName}`] = join(
      telemetryContractPath,
      `${moduleName}.ts`
    );
  }
  for (const moduleName of TELEMETRY_CONTRACT_SRC_MODULES) {
    aliases[`@closedloop-ai/telemetry-contract/${moduleName}`] = join(
      telemetryContractPath,
      "src",
      `${moduleName}.ts`
    );
  }
  aliases["@clerk/nextjs/errors"] = join(
    repoRoot,
    "apps/app/vitest-mocks/clerk-nextjs-errors.ts"
  );
  aliases["@clerk/nextjs/server"] = join(
    repoRoot,
    "apps/app/vitest-mocks/clerk-nextjs-server.ts"
  );
  aliases["@clerk/nextjs"] = join(
    repoRoot,
    "apps/storybook/.storybook/clerk-nextjs-mock.tsx"
  );
  aliases["@repo/collaboration/shared/room-utils"] = join(
    repoRoot,
    "apps/storybook/.storybook/collaboration-room-utils-mock.ts"
  );
  Object.assign(aliases, workspaceExportAliases(repoRoot));
  aliases["@repo"] = join(repoRoot, "packages");

  return aliases;
}

const PROBED_EXTENSIONS = new Set(["", ".js", ".jsx", ".ts", ".tsx"]);
const EXPORT_CONDITIONS = ["import", "default"] as const;

type ExportTarget = string | { [condition: string]: ExportTarget };
const ExportTargetSchema: z.ZodType<ExportTarget> = z.lazy(() =>
  z.union([z.string(), z.record(z.string(), ExportTargetSchema)])
);
const ExportsSchema = z.record(z.string(), ExportTargetSchema);
const WorkspaceManifestSchema = z.object({
  name: z.string().optional(),
  exports: z.unknown().optional(),
});

function workspaceExportAliases(repoRoot: string): Record<string, string> {
  const entries: [string, string][] = [];
  const packagesDir = join(repoRoot, "packages");
  for (const dir of readdirSync(packagesDir)) {
    const manifestPath = join(packagesDir, dir, "package.json");
    if (!existsSync(manifestPath)) {
      continue;
    }
    const { name, exports } = WorkspaceManifestSchema.parse(
      JSON.parse(readFileSync(manifestPath, "utf8"))
    );
    if (!(name?.startsWith("@repo/") && exports)) {
      continue;
    }
    for (const [subpath, target] of Object.entries(
      ExportsSchema.parse(exports)
    )) {
      entries.push(exportAlias(name, subpath, target, join(packagesDir, dir)));
    }
  }
  entries.sort(([a], [b]) => b.length - a.length);
  const aliases: Record<string, string> = {};
  for (const [find, replacement] of entries) {
    if (find in aliases) {
      throw new Error(`Two \`exports\` entries alias "${find}".`);
    }
    aliases[find] = replacement;
  }
  return aliases;
}

function exportAlias(
  name: string,
  subpath: string,
  exportTarget: ExportTarget,
  packageDir: string
): [string, string] {
  const target = resolveExportTarget(exportTarget);
  const find = `${name}${subpath.slice(1)}`;
  if (target !== undefined && !subpath.includes("*") && !target.includes("*")) {
    return [find, join(packageDir, target)];
  }
  const star = target?.indexOf("*") ?? -1;
  if (
    target === undefined ||
    !(subpath === "./*" || subpath.endsWith("/*")) ||
    subpath.indexOf("*") !== subpath.length - 1 ||
    target[star - 1] !== "/" ||
    target.includes("*", star + 1) ||
    !PROBED_EXTENSIONS.has(target.slice(star + 1))
  ) {
    throw new Error(
      `${name}'s \`exports\` entry "${subpath}" has no Vite string-alias ` +
        "equivalent; teach apps/storybook/.storybook/module-aliases.ts its shape."
    );
  }
  return [find.slice(0, -2), join(packageDir, target.slice(0, star - 1))];
}

function resolveExportTarget(target: ExportTarget): string | undefined {
  if (typeof target === "string") {
    return target;
  }
  const condition = EXPORT_CONDITIONS.find((key) => key in target);
  return condition === undefined
    ? undefined
    : resolveExportTarget(target[condition]);
}
