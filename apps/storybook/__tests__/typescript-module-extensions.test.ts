// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Options } from "storybook/internal/types";
import { build, type Plugin, type PluginOption } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import mainConfig from "../.storybook/main";

const STORYBOOK_DIR = join(import.meta.dirname, "..");
const EXTERNALIZE_ALL = /.*/;
const DOCGEN_PLUGIN_NAME = "storybook:react-docgen-plugin";
const SWC_PLUGIN_NAME = "vite-plugin-storybook-nextjs-swc";

const TS_ONLY_SOURCE = [
  'export const FLAG_KEY = "closedloop:example" as const;',
  "export type FlagKey = typeof FLAG_KEY;",
  "export const read = (key: FlagKey): string => key;",
].join("\n");

type VitePluginFactory = (options: { dir: string }) => PluginOption[];

async function loadFrameworkPlugins(): Promise<Plugin[]> {
  const requireFromFramework = createRequire(
    createRequire(import.meta.url).resolve(
      "@storybook/nextjs-vite/package.json"
    )
  );
  const entry = requireFromFramework.resolve("vite-plugin-storybook-nextjs");
  const loaded: { default: VitePluginFactory } = await import(
    pathToFileURL(entry).href
  );
  return loaded
    .default({ dir: STORYBOOK_DIR })
    .flat()
    .filter(
      (plugin): plugin is Plugin =>
        typeof plugin === "object" && plugin !== null && "name" in plugin
    );
}

async function pluginsAfterViteFinal(frameworkPlugins: Plugin[]) {
  const docgenStub: Plugin = {
    name: DOCGEN_PLUGIN_NAME,
    transform: () => null,
  };
  const viteConfig = await mainConfig.viteFinal?.(
    { plugins: [...frameworkPlugins, docgenStub] },
    { configType: "DEVELOPMENT" } as Options
  );
  return viteConfig?.plugins ?? [];
}

async function bundle(plugins: PluginOption[], entry: string) {
  const output = await build({
    root: STORYBOOK_DIR,
    configFile: false,
    logLevel: "silent",
    plugins,
    build: {
      write: false,
      lib: { entry, formats: ["es"], fileName: "out" },
      rollupOptions: { external: [EXTERNALIZE_ALL] },
    },
  });
  const outputs = Array.isArray(output) ? output : [output];
  return outputs
    .flatMap((result) => ("output" in result ? result.output : []))
    .map((chunk) => ("code" in chunk ? chunk.code : ""))
    .join("\n");
}

describe("TypeScript module extensions in the Storybook Vite build (ISS-13485)", () => {
  let workDir: string;

  beforeEach(() => {
    workDir = mkdtempSync(join(tmpdir(), "storybook-ts-ext-"));
  });

  afterEach(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it.each([".mts", ".cts"])(
    "the framework SWC plugin alone cannot parse TypeScript in a %s file",
    async (extension) => {
      const entry = join(workDir, `contract${extension}`);
      writeFileSync(entry, TS_ONLY_SOURCE);
      const swcOnly = (await loadFrameworkPlugins()).filter(
        (plugin) => plugin.name === SWC_PLUGIN_NAME
      );
      expect(swcOnly).toHaveLength(1);

      await expect(bundle(swcOnly, entry)).rejects.toThrow(
        "Expected a semicolon"
      );
    }
  );

  it.each([".mts", ".cts"])(
    "the plugins viteFinal produces build a %s file with TypeScript-only syntax",
    async (extension) => {
      const entry = join(workDir, `contract${extension}`);
      writeFileSync(entry, TS_ONLY_SOURCE);
      const plugins = await pluginsAfterViteFinal(await loadFrameworkPlugins());

      const code = await bundle(plugins, entry);

      expect(code).toContain("closedloop:example");
      expect(code).not.toContain("typeof FLAG_KEY");
    }
  );
});
