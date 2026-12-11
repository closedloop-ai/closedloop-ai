import { type Plugin, transformWithOxc } from "vite";

const TS_MODULE_EXTENSION = /\.[cm]ts$/;
const QUERY_OR_HASH = /[?#].*$/;

export const TS_MODULE_EXTENSIONS_PLUGIN_NAME =
  "closedloop:typescript-module-extensions";

export function typescriptModuleExtensions(): Plugin {
  return {
    name: TS_MODULE_EXTENSIONS_PLUGIN_NAME,
    enforce: "pre",
    async transform(code, id) {
      const path = id.replace(QUERY_OR_HASH, "");
      if (path.includes("/node_modules/") || !TS_MODULE_EXTENSION.test(path)) {
        return null;
      }
      const result = await transformWithOxc(code, path, { sourcemap: true });
      return { code: result.code, map: result.map };
    },
  };
}
