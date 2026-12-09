type FixtureModules = Readonly<Record<string, readonly string[]>>;

const COMPUTED_KEY = 'const key = ["execFile", "Sync"].join("");';
const EXEC_SYNC_MODULE = [
  'import { execSync } from "node:child_process";',
  'export const run = (): unknown => execSync("ls");',
];

export const HOP_FIXTURES: FixtureModules = {
  "cast-namespace.ts": [
    'import * as cp from "node:child_process";',
    COMPUTED_KEY,
    "export const hop = (): unknown => (cp as any)[key];",
  ],
  "computed-key.ts": [
    'import { execFileSync } from "node:child_process";',
    COMPUTED_KEY,
    "export const fns: Record<string, unknown> = { [key]: execFileSync };",
  ],
  "element-literal.ts": [
    'import * as cp from "node:child_process";',
    'export const hop = (): unknown => cp["execFileSync"];',
  ],
  "default-import.ts": [
    'import cp from "node:child_process";',
    COMPUTED_KEY,
    'export const run = (): unknown => cp.execFileSync("ls");',
    "export const hop = (): unknown => (cp as any)[key];",
  ],
  "any-alias.ts": [
    'import { spawnSync as s } from "child_process";',
    "export const f: any = s;",
  ],
  "star-consumer.ts": [
    'import * as b from "./star-barrel.js";',
    COMPUTED_KEY,
    "export const hop = (): unknown => (b as any)[key];",
  ],
  "named-consumer.ts": [
    'import * as b from "./named-barrel.js";',
    "export const hop = (): unknown => b.probe;",
  ],
  "keychain-namespace.ts": [
    'import * as km from "../cost/anthropic-keychain.js";',
    "export const t: any = km;",
  ],
  "shorthand-namespace.ts": [
    'import * as cp from "node:child_process";',
    "const run = (deps: { cp: unknown }): unknown => deps.cp;",
    "export const hop = (): unknown => run({ cp });",
  ],
  "destructure.ts": [
    'import * as cp from "node:child_process";',
    "const { execFileSync: q } = cp;",
    "export { q };",
  ],
  "destructured-require.ts": [
    'const { execFileSync: r } = require("node:child_process");',
    "export { r };",
  ],
  "dynamic-load.ts": [
    "export async function load(): Promise<unknown> {",
    '  return await import("node:child_process");',
    "}",
    "export function builtin(): unknown {",
    '  return process.getBuiltinModule("node:child_process");',
    "}",
  ],
  "builtin-computed.ts": [
    "export const load = (): unknown =>",
    '  process.getBuiltinModule(["node:child", "_process"].join(""));',
  ],
  "builtin-cast.ts": [
    "export const load = (): unknown =>",
    '  (process as any).getBuiltinModule("node:child_process");',
  ],
  "require-alias.ts": [
    "const r = require;",
    'export const load = (): unknown => r("child_process");',
  ],
  "module-require.ts": [
    'export const load = (): unknown => module.require("child_process");',
  ],
  "unknown-specifier.ts": [
    "export function loadAny(name: string): Promise<unknown> {",
    "  return import(name);",
    "}",
  ],
  "reexport-hub.ts": ['export * from "./reexported-only.js";'],
  "require-hub.ts": [
    'export const loaded: unknown = require("./required-only.js");',
  ],
  "import-equals-hub.ts": [
    'import z = require("./import-equals-only.js");',
    "export { z };",
  ],
  "internals-consumer.ts": [
    'import { _internals } from "./internals-seam.js";',
    "export const go = (): unknown => _internals.detectBinaryTool();",
  ],
  "wrapper-consumer.ts": [
    'import { scan } from "./allowed-wrapper.js";',
    "export const go = (): unknown => scan();",
  ],
  "negative.ts": [
    'import { execFile, spawn, type execFileSync } from "node:child_process";',
    'import type { spawnSync } from "child_process";',
    'import * as cp from "node:child_process";',
    "type Blocking = typeof execFileSync | typeof spawnSync | typeof cp.execSync;",
    "export function safe(): Blocking | undefined {",
    '  execFile("ls", () => undefined);',
    '  spawn("ls");',
    '  cp.execFile("ls", () => undefined);',
    '  process.getBuiltinModule("node:path");',
    "  return undefined;",
    "}",
  ],
};

export const INDIRECT_FIXTURES: FixtureModules = {
  "star-barrel.ts": ['export * from "node:child_process";'],
  "named-barrel.ts": [
    'export { hasKeychainCredentialCached as probe } from "../cost/anthropic-keychain.js";',
  ],
  "reexported-only.ts": EXEC_SYNC_MODULE,
  "required-only.ts": EXEC_SYNC_MODULE,
  "import-equals-only.ts": EXEC_SYNC_MODULE,
  "allowed-wrapper.ts": [
    'import { execFileSync } from "node:child_process";',
    "function probe(): unknown {",
    '  return execFileSync("ls");',
    "}",
    "export function scan(): unknown {",
    "  return probe();",
    "}",
  ],
  "internals-seam.ts": [
    'import { execFileSync } from "node:child_process";',
    "function detectBinaryTool(): unknown {",
    '  return execFileSync("ls");',
    "}",
    "export const _internals = { detectBinaryTool };",
  ],
};
