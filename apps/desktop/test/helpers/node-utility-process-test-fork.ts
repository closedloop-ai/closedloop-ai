import { createRequire, Module } from "node:module";
import { fileURLToPath } from "node:url";
import {
  forkNodeUtilityProcess,
  type NodeUtilityProcess,
  type NodeUtilityProcessForkOptions,
} from "../../src/main/utility-process/node-utility-process-fork.js";

const BUILT_JS_SUFFIX = /\.js$/;
const require = createRequire(import.meta.url);
const ELECTRON_MODULE_PATH = require.resolve("electron");
const FAKE_ELECTRON_VERSION = "0.0.0-test";
const TSX_IN_WORKER_THREADS = fileURLToPath(
  new URL(
    "../fixtures/utility-process/register-tsx-in-worker-threads.mjs",
    import.meta.url
  )
);

export function forkSourceWorker(
  modulePath: string,
  args: string[],
  options: NodeUtilityProcessForkOptions,
  extraEnv: NodeJS.ProcessEnv = {}
): NodeUtilityProcess {
  return forkNodeUtilityProcess(
    modulePath.replace(BUILT_JS_SUFFIX, ".ts"),
    args,
    {
      ...options,
      env: { ...(options.env ?? process.env), ...extraEnv },
      execArgv: ["--import", "tsx", "--import", TSX_IN_WORKER_THREADS],
    }
  );
}

export function installFakeElectron(utilityProcess: {
  fork: (...args: unknown[]) => unknown;
}): void {
  const fake = new Module(ELECTRON_MODULE_PATH);
  fake.filename = ELECTRON_MODULE_PATH;
  fake.loaded = true;
  fake.exports = { utilityProcess };
  require.cache[ELECTRON_MODULE_PATH] = fake;
  Object.defineProperty(process.versions, "electron", {
    value: FAKE_ELECTRON_VERSION,
    configurable: true,
  });
}

export function uninstallFakeElectron(): void {
  Reflect.deleteProperty(require.cache, ELECTRON_MODULE_PATH);
  Reflect.deleteProperty(process.versions, "electron");
}
