import { resolve } from "node:path";
import { defineConfig } from "vite";
import {
  ASSET_FILE_NAMES,
  electronNodeBuildBase,
  importMetaForCommonJs,
  runtimeExternals,
  WORKSPACE_INLINE,
  workspaceAlias,
} from "./vite.main.config.ts";

export default defineConfig({
  ...electronNodeBuildBase,
  plugins: [importMetaForCommonJs()],
  resolve: { alias: workspaceAlias },
  ssr: {
    ...electronNodeBuildBase.ssr,
    resolve: {
      conditions: ["module", "browser", "development|production"],
      mainFields: ["browser", "module", "jsnext:main", "jsnext"],
    },
  },
  build: {
    ...electronNodeBuildBase.build,
    outDir: "dist/main",
    emptyOutDir: false,
    rollupOptions: {
      input: {
        "preload-design-system": resolve("src/main/preload-design-system.ts"),
      },
      external: runtimeExternals(WORKSPACE_INLINE),
      output: {
        format: "cjs",
        entryFileNames: "[name].cjs",
        codeSplitting: false,
        assetFileNames: ASSET_FILE_NAMES,
      },
    },
  },
});
