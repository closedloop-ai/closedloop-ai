import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  pinnedReporters,
  resolveLaneWorkers,
  shardFromEnv,
} from "@repo/vitest-config";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { configDefaults, defineConfig } from "vitest/config";
import { FORKS_ONLY_FILES } from "./vitest.forks-only-files";
import { sharedPlatformAliases } from "./vitest-shared-aliases";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const appRoot = path.resolve(__dirname, "./");
const GLOB_SYNTAX = /[()[\]{}*?!+@]/g;
const forksOnlyFiles = Object.keys(FORKS_ONLY_FILES).map((file) =>
  file.replace(GLOB_SYNTAX, String.raw`\$&`)
);

function bracketRouteAliasPlugin(): Plugin {
  return {
    name: "bracket-route-alias",
    resolveId(source, importer) {
      if (!importer?.includes("[")) {
        return null;
      }
      if (!source.startsWith("@/")) {
        return null;
      }
      const resolved = path.resolve(appRoot, source.slice(2));
      return resolved;
    },
  };
}

export default defineConfig({
  plugins: [react(), bracketRouteAliasPlugin()],
  test: {
    reporters: pinnedReporters(),
    maxWorkers: resolveLaneWorkers(),
    ...shardFromEnv(),
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    envPrefix: "NEXT_PUBLIC_",
    exclude: [...configDefaults.exclude, "e2e/**"],
    vmMemoryLimit: "1GB",
    projects: [
      {
        extends: true,
        test: {
          name: "vm",
          pool: "vmThreads",
          exclude: [...configDefaults.exclude, "e2e/**", ...forksOnlyFiles],
        },
      },
      {
        extends: true,
        test: {
          name: "forks-only",
          pool: "forks",
          include: forksOnlyFiles,
        },
      },
    ],
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./"),
      ...sharedPlatformAliases,
      "@repo/cost": path.resolve(
        import.meta.dirname,
        "../../packages/cost/src"
      ),
      "@repo/document-schema": path.resolve(
        import.meta.dirname,
        "../../packages/document-schema/src"
      ),
      "@repo/design-system": path.resolve(
        import.meta.dirname,
        "../../packages/design-system"
      ),
      "@closedloop-ai/design-system": path.resolve(
        import.meta.dirname,
        "../../packages/design-system"
      ),
      "@repo/loops-api": path.resolve(
        import.meta.dirname,
        "../../packages/loops-api/src"
      ),
      "@closedloop-ai/loops-api": path.resolve(
        import.meta.dirname,
        "../../packages/loops-api/src"
      ),
      "@repo/realtime-contract": path.resolve(
        import.meta.dirname,
        "../../packages/realtime-contract/src"
      ),
      "@repo/realtime-client": path.resolve(
        import.meta.dirname,
        "../../packages/realtime-client/src"
      ),
      "@repo": path.resolve(import.meta.dirname, "../../packages"),
      "@mdxeditor/editor/style.css": path.resolve(
        import.meta.dirname,
        "./__tests__/__mocks__/mdxeditor-style.ts"
      ),
      "@mdxeditor/editor": path.resolve(
        import.meta.dirname,
        "./__tests__/__mocks__/mdxeditor.ts"
      ),
      "@lexical/rich-text": path.resolve(
        import.meta.dirname,
        "./__tests__/__mocks__/lexical-rich-text.ts"
      ),
      "@lexical/list": path.resolve(
        import.meta.dirname,
        "./__tests__/__mocks__/lexical-list.ts"
      ),
      lexical: path.resolve(
        import.meta.dirname,
        "./__tests__/__mocks__/lexical.ts"
      ),
      "server-only": path.resolve(
        import.meta.dirname,
        "../../packages/typescript-config/vitest-server-only-stub.ts"
      ),
      "@clerk/nextjs/errors": path.resolve(
        import.meta.dirname,
        "./vitest-mocks/clerk-nextjs-errors.ts"
      ),
      "@clerk/nextjs/server": path.resolve(
        import.meta.dirname,
        "./vitest-mocks/clerk-nextjs-server.ts"
      ),
      "@clerk/nextjs": path.resolve(
        import.meta.dirname,
        "./vitest-mocks/clerk-nextjs.ts"
      ),
      "@posthog/next": path.resolve(
        import.meta.dirname,
        "./vitest-mocks/posthog-next.tsx"
      ),
    },
  },
});
