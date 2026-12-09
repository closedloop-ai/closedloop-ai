import { registerHooks } from "node:module";
import path from "node:path";
import { initialize, resolve } from "./esm-store-resolver-hooks.mjs";

const STORE_MODULE_DIR = /[\\/]\.pnpm[\\/][^\\/]+[\\/]node_modules$/;

const storeDirs = (process.env.NODE_PATH ?? "")
  .split(path.delimiter)
  .filter((entry) => STORE_MODULE_DIR.test(entry));

initialize({ storeDirs });
registerHooks({ resolve });
