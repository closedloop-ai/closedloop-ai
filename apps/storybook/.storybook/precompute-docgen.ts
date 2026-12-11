import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { createFilter, type Plugin } from "vite";

export const DOCGEN_TS_PLUGIN_NAME = "vite:react-docgen-typescript";

export type DocgenScope = { include: string[]; exclude: string[] };

export type GlobSync = (
  pattern: string,
  options: { absolute: boolean; cwd: string; ignore: string[]; nodir: boolean }
) => string[];

type DocgenTransform = (this: unknown, code: string, id: string) => unknown;

type Precomputed = { append: string } | "source" | null;

export function precomputeDocgen(
  docgen: Plugin,
  scope: DocgenScope,
  releaseHeap: () => void
): Plugin {
  const original = docgen.transform;
  if (typeof original !== "function") {
    throw new Error(
      `${DOCGEN_TS_PLUGIN_NAME} no longer exposes a plain transform function; ` +
        "apps/storybook/.storybook/precompute-docgen.ts cannot precompute its output."
    );
  }
  const transformDocgen = original as DocgenTransform;
  const transforms = createFilter(scope.include, scope.exclude);
  const results = new Map<string, Precomputed>();
  const warned = new Set<string>();
  let root = process.cwd();
  let ready = false;

  const warnOutsideProgram = (context: unknown, fileId: string) => {
    if (warned.has(fileId)) {
      return;
    }
    warned.add(fileId);
    (context as { warn: (message: string) => void }).warn(
      `Skipping docgen for "${fileId}" because it is not included in the active TypeScript project.`
    );
  };

  const replay = function transform(
    this: unknown,
    code: string,
    id: string
  ): unknown {
    if (!ready) {
      return transformDocgen.call(this, code, id);
    }
    const file = id.split("?", 1)[0];
    if (!transforms(file)) {
      return;
    }
    const fileId = resolve(file);
    const result = results.get(fileId);
    if (result === undefined) {
      warnOutsideProgram(this, fileId);
      return code;
    }
    if (result === "source") {
      return code;
    }
    if (result === null) {
      return null;
    }
    return {
      code: `${code}${code.endsWith("\n") ? "" : "\n"}${result.append}`,
      map: null,
    };
  };
  docgen.transform = replay as Plugin["transform"];

  return {
    name: "closedloop:precompute-docgen",
    configResolved(resolvedConfig) {
      root = resolvedConfig.root;
    },
    async buildStart() {
      for (const file of inDocgenOrder(docgenRootFiles(scope, root))) {
        const code = await readFile(file, "utf8");
        const result = await transformDocgen.call(this, code, file);
        results.set(file, toPrecomputed(file, code, result));
      }
      const teardown = docgen.buildEnd;
      if (typeof teardown === "function") {
        (teardown as (this: unknown) => void).call(this);
      }
      releaseHeap();
      ready = true;
    },
  };
}

export function docgenRootFiles(scope: DocgenScope, root: string): string[] {
  const globSync = docgenPluginGlob();
  const files = new Set<string>();
  for (const pattern of scope.include) {
    for (const file of globSync(pattern, {
      absolute: true,
      cwd: root,
      ignore: scope.exclude,
      nodir: true,
    })) {
      files.add(resolve(file));
    }
  }
  return [...files].sort();
}

export function docgenPluginGlob(): GlobSync {
  const requireHere = createRequire(import.meta.url);
  const reactVite = createRequire(
    requireHere.resolve("@storybook/nextjs-vite/package.json")
  ).resolve("@storybook/react-vite/package.json");
  const pluginDir = createRequire(reactVite)
    .resolve.paths(DOCGEN_TS_PLUGIN_PACKAGE)
    ?.map((dir) => join(dir, DOCGEN_TS_PLUGIN_PACKAGE))
    .find((dir) => existsSync(join(dir, "package.json")));
  if (!pluginDir) {
    throw new Error(`${DOCGEN_TS_PLUGIN_PACKAGE} is not installed`);
  }
  const glob: { globSync: GlobSync } = createRequire(
    join(pluginDir, "package.json")
  )("glob");
  return glob.globSync;
}

function toPrecomputed(
  file: string,
  code: string,
  result: unknown
): Precomputed {
  if (result === null || result === undefined) {
    return null;
  }
  if (result === code) {
    return "source";
  }
  const output = (result as { code?: unknown }).code;
  const prefix = `${code}${code.endsWith("\n") ? "" : "\n"}`;
  if (typeof output === "string" && output.startsWith(prefix)) {
    return { append: output.slice(prefix.length) };
  }
  throw new Error(
    `${DOCGEN_TS_PLUGIN_NAME} returned output for "${file}" that is not the source ` +
      "with a docgen block appended; apps/storybook/.storybook/precompute-docgen.ts " +
      "cannot replay it."
  );
}

function inDocgenOrder(files: string[]): string[] {
  const rank = (file: string) => {
    const index = DOCGEN_ORDER.findIndex((dir) => file.includes(dir));
    return index === -1 ? DOCGEN_ORDER.length : index;
  };
  return [...files].sort((a, b) => rank(a) - rank(b));
}

const DOCGEN_TS_PLUGIN_PACKAGE =
  "@joshwooding/vite-plugin-react-docgen-typescript";
const DOCGEN_ORDER = [
  "/packages/design-system/",
  "/packages/app/",
  "/apps/desktop/",
];
