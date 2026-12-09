import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import type { StorybookConfig } from "@storybook/nextjs-vite";
import ts from "typescript6";
import { mergeAlias, type Plugin, type PluginOption } from "vite";
import { storybookModuleAliases } from "./module-aliases";
import {
  DOCGEN_TS_PLUGIN_NAME,
  type DocgenScope,
  precomputeDocgen,
} from "./precompute-docgen";
import { typescriptModuleExtensions } from "./typescript-module-extensions";

const require = createRequire(import.meta.url);

const getAbsolutePath = (value: string) =>
  dirname(require.resolve(join(value, "package.json")));

const zodPath = getAbsolutePath("zod");
const NODE_MODULES_PATTERN = /node_modules/;
const TS_SOURCE_PATTERN = /\.tsx?$/;
const DOCGEN_PLUGIN_NAME = "storybook:react-docgen-plugin";
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const DOCGEN_SCOPE: DocgenScope = {
  include: [
    "**/*.tsx",
    "**/*.ts",
    "../../packages/design-system/**/*.tsx",
    "../../packages/app/**/*.tsx",
    "../../apps/desktop/src/renderer/**/*.tsx",
  ],
  exclude: [
    "**/*.stories.tsx",
    "**/*.test.ts",
    "**/*.test.tsx",
    "**/__tests__/**",
  ].map((pattern) => `${repoRoot}${pattern}`),
};

const config: StorybookConfig = {
  stories: [
    "../stories/**/*.mdx",
    "../stories/**/*.stories.@(js|jsx|mjs|ts|tsx)",
    "../../../packages/app/*/components/**/*.stories.@(ts|tsx)",
    "../../../packages/app/*/*/components/**/*.stories.@(ts|tsx)",
    "../../../apps/desktop/src/renderer/components/**/*.stories.@(ts|tsx)",
  ],
  addons: [
    getAbsolutePath("@chromatic-com/storybook"),
    getAbsolutePath("@storybook/addon-themes"),
    getAbsolutePath("@storybook/addon-docs"),
    getAbsolutePath("@storybook/addon-a11y"),
    getAbsolutePath("@storybook/addon-vitest"),
    {
      name: getAbsolutePath("@storybook/addon-mcp"),
      options: {
        toolsets: { test: true },
      },
    },
  ],
  features: {
    componentsManifest: true,
  },
  tags: {
    deprecated: { defaultFilterSelection: "exclude" },
  },
  // Vite rather than Webpack. `@storybook/addon-vitest` (and therefore
  // Webpack-based `@storybook/nextjs`, and says so at boot.
  framework: {
    name: getAbsolutePath("@storybook/nextjs-vite"),
    options: {},
  },
  staticDirs: ["../public", { from: "../../app/public", to: "/app-public" }],
  typescript: {
    // Carried over verbatim from the Webpack config on purpose. The Vite
    reactDocgen: "react-docgen-typescript",
    reactDocgenTypescriptOptions: {
      shouldExtractLiteralValuesFromEnum: true,
      shouldRemoveUndefinedFromOptional: true,
      include: DOCGEN_SCOPE.include,
      exclude: DOCGEN_SCOPE.exclude,
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
        skipLibCheck: true,
        allowJs: false,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        target: ts.ScriptTarget.ESNext,
        strict: true,
      },
      propFilter: (prop) =>
        prop.parent ? !NODE_MODULES_PATTERN.test(prop.parent.fileName) : true,
    },
  },
  viteFinal: (viteConfig, options) => {
    viteConfig.resolve ??= {};
    viteConfig.resolve.alias = mergeAlias(viteConfig.resolve.alias, {
      "@closedloop-ai/design-system": join(repoRoot, "packages/design-system"),
      "@repo/design-system": join(repoRoot, "packages/design-system"),
      "@posthog/next": join(repoRoot, "apps/app/vitest-mocks/posthog-next.tsx"),
      ...storybookModuleAliases(repoRoot),
      zod: zodPath,
    });
    let docgenPluginPatched = false;
    for (const plugin of viteConfig.plugins?.flat() ?? []) {
      const p = plugin as { name?: string; transform?: unknown };
      if (p?.name !== DOCGEN_PLUGIN_NAME) {
        continue;
      }
      const original = p.transform as (
        this: unknown,
        code: string,
        id: string
      ) => unknown;
      p.transform = function transform(code: string, id: string) {
        if (!TS_SOURCE_PATTERN.test(id.split("?")[0])) {
          return null;
        }
        return original.call(this, code, id);
      };
      docgenPluginPatched = true;
    }
    if (!docgenPluginPatched) {
      throw new Error(
        `Storybook's Vite config no longer contains a plugin named "${DOCGEN_PLUGIN_NAME}". ` +
          "The react-docgen JS-parser constraint in apps/storybook/.storybook/main.ts is no longer " +
          "being applied; find the plugin's new name and update DOCGEN_PLUGIN_NAME."
      );
    }

    viteConfig.plugins ??= [];
    viteConfig.plugins.unshift(typescriptModuleExtensions());
    viteConfig.plugins.push(releaseDocgenHeap());
    if (options.configType === "PRODUCTION") {
      viteConfig.plugins.push(
        precomputeDocgen(
          findDocgenTypescriptPlugin(viteConfig.plugins),
          DOCGEN_SCOPE,
          forceMemoryReducingGc
        )
      );
    }

    // The Webpack config carried an `extensionAlias` mapping `.js` specifiers
    return viteConfig;
  },
};

export default config;

function releaseDocgenHeap(): Plugin {
  return {
    name: "closedloop:release-docgen-heap",
    renderStart() {
      forceMemoryReducingGc();
    },
  };
}

function forceMemoryReducingGc(): void {
  setFlagsFromString("--expose-gc");
  const gc: unknown = runInNewContext("globalThis.gc");
  setFlagsFromString("--no-expose-gc");
  if (typeof gc === "function") {
    gc({ type: "major", execution: "sync", flavor: "last-resort" });
  }
}

function findDocgenTypescriptPlugin(plugins: PluginOption[]): Plugin {
  const docgen = plugins
    .flat()
    .find(
      (plugin): plugin is Plugin =>
        (plugin as Plugin | null)?.name === DOCGEN_TS_PLUGIN_NAME
    );
  if (!docgen) {
    throw new Error(
      `Storybook's Vite config no longer contains a plugin named "${DOCGEN_TS_PLUGIN_NAME}". ` +
        "apps/storybook/.storybook/precompute-docgen.ts can no longer run docgen ahead of " +
        "the transform phase; find the plugin's new name and update DOCGEN_TS_PLUGIN_NAME."
    );
  }
  return docgen;
}
