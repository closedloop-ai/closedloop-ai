import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { resolve } from "node:path";
import { defineConfig, type Plugin, type UserConfig } from "vite";

export const WORKSPACE_INLINE = [
  "@repo/api",
  "@repo/attribution-engine",
  "@repo/lib",
  "@repo/shared-platform",
  "@closedloop-ai/loops-api",
  "@repo/cost",
  "@repo/realtime-client",
  "@repo/realtime-contract",
];

const CLOSEDLOOP_CLI_INLINE_SUBPATHS = [
  "@repo/app/onboarding/components/guided-onboarding-welcome-copy",
  "@repo/app/onboarding/lib/analyzed-session-sources",
  "@repo/app/onboarding/lib/legal-links",
  "@repo/app/shared/lib/data-sync-copy",
  "@repo/app/shared/lib/data-sync-level-options",
];

export const workspaceAlias: Record<string, string> = {
  "@repo/api": resolve("../../packages/api"),
  "@repo/lib": resolve("../../packages/lib"),
};

const MAIN_WORKER_ENTRIES: Record<string, string> = {
  "db-host-worker": resolve("src/main/database/db-host/db-host-worker.ts"),
  "db-store-worker": resolve("src/main/database/db-host/db-store-worker.ts"),
  "agent-session-sync-payload-worker": resolve(
    "src/main/agent-sync/agent-session-sync-payload-worker.ts"
  ),
  "historical-parse-worker": resolve(
    "src/main/collectors/engine/historical-parse-worker.ts"
  ),
  "attribution-worker": resolve("src/main/attribution/attribution-worker.ts"),
  "pack-scan-worker": resolve("src/main/packs/pack-scan-worker.ts"),
  "opencode-materialize-worker": resolve(
    "src/main/transcript-sync/opencode-materialize-worker.ts"
  ),
  "transcript-inventory-worker": resolve(
    "src/main/transcript-sync/transcript-inventory-worker.ts"
  ),
};

export const ELECTRON_NODE_TARGET = "node24";

export const ASSET_FILE_NAMES = "chunks/[name]-[hash].[ext]";

export const PACKAGE_MANIFEST_PATH = resolve("package.json");

const ELECTRON_SUBPATH = /^electron\/.+/;

const REGEX_METACHARACTER = /[.*+?^${}()|[\]\\]/g;

function escapeRegex(value: string): string {
  return value.replace(REGEX_METACHARACTER, String.raw`\$&`);
}

export function runtimeExternals(
  inlined: readonly string[],
  inlinedSubpaths: readonly string[] = []
): (string | RegExp)[] {
  const manifest = JSON.parse(readFileSync(PACKAGE_MANIFEST_PATH, "utf8")) as {
    dependencies?: Record<string, string>;
  };
  const dependencies = Object.keys(manifest.dependencies ?? {}).filter(
    (name) => !inlined.includes(name)
  );
  const subpathAlternation = dependencies.map(escapeRegex).join("|");
  const notInlinedSubpath =
    inlinedSubpaths.length === 0
      ? ""
      : `(?!(?:${inlinedSubpaths.map(escapeRegex).join("|")})$)`;
  return [
    "electron",
    ELECTRON_SUBPATH,
    ...builtinModules.flatMap((name) => [name, `node:${name}`]),
    ...dependencies,
    new RegExp(`^${notInlinedSubpath}(${subpathAlternation})/.+`),
  ];
}

export const electronNodeBuildBase: UserConfig = {
  publicDir: false,
  define: {
    "process.env": "process.env",
    "global.process.env": "global.process.env",
    "globalThis.process.env": "globalThis.process.env",
  },
  envPrefix: ["MAIN_VITE_", "VITE_"],
  ssr: { noExternal: true },
  build: {
    target: ELECTRON_NODE_TARGET,
    ssr: true,
    ssrEmitAssets: true,
    minify: false,
    reportCompressedSize: false,
    copyPublicDir: false,
    modulePreload: false,
    sourcemap: true,
  },
};

export function importMetaForCommonJs(): Plugin {
  return {
    name: "desktop:import-meta-cjs",
    apply: "build",
    enforce: "pre",
    resolveImportMeta(property, { format }) {
      if (format !== "cjs") {
        return null;
      }
      if (property === "url") {
        return 'require("url").pathToFileURL(__filename).href';
      }
      if (property === "filename") {
        return "__filename";
      }
      if (property === "dirname") {
        return "__dirname";
      }
      return null;
    },
  };
}

export default defineConfig({
  ...electronNodeBuildBase,
  resolve: {
    alias: workspaceAlias,
    conditions: ["node"],
    mainFields: ["module", "jsnext:main", "jsnext"],
  },
  build: {
    ...electronNodeBuildBase.build,
    outDir: "dist/main",
    rollupOptions: {
      input: {
        index: resolve("src/main/index.ts"),
        daemon: resolve("src/daemon/daemon-main.ts"),
        closedloop: resolve("src/daemon/cli/closedloop-cli.ts"),
        "attribution-replay": resolve(
          "src/main/attribution/attribution-replay.ts"
        ),
        ...MAIN_WORKER_ENTRIES,
      },
      external: runtimeExternals(
        WORKSPACE_INLINE,
        CLOSEDLOOP_CLI_INLINE_SUBPATHS
      ),
      output: {
        format: "es",
        entryFileNames: "[name].js",
        chunkFileNames: "[name]-[hash].js",
        assetFileNames: ASSET_FILE_NAMES,
      },
    },
  },
});
