import { type SpawnSyncReturns, spawnSync } from "node:child_process";

export const CHILD_SPAWN_TIMEOUT_MS = 30_000;
export const CHILD_CASE_TIMEOUT_MS = 2 * CHILD_SPAWN_TIMEOUT_MS;

export type ModuleChildOptions = {
  body: string;
  cwd: string;
  env?: NodeJS.ProcessEnv;
  moduleUrl: string;
  nodeArgs?: readonly string[];
  prelude?: string;
  scriptArgs?: readonly string[];
  timeoutMs?: number;
};

export function spawnModuleChild(
  options: ModuleChildOptions
): SpawnSyncReturns<string> {
  const script = [
    options.prelude ?? "",
    `const m = await import(${JSON.stringify(options.moduleUrl)});`,
    "const out = (v) => process.stdout.write(JSON.stringify(v === undefined ? null : v));",
    options.body,
  ].join("\n");
  const result = spawnSync(
    process.execPath,
    [
      ...(options.nodeArgs ?? []),
      "--input-type=module",
      "-e",
      script,
      ...(options.scriptArgs ?? []),
    ],
    {
      cwd: options.cwd,
      encoding: "utf8",
      env: options.env,
      timeout: options.timeoutMs ?? CHILD_SPAWN_TIMEOUT_MS,
    }
  );
  if (result.error) {
    throw new Error(`child did not run: ${result.error.message}`);
  }
  return result;
}

export function runModuleInChild<T>(options: ModuleChildOptions): T {
  const result = spawnModuleChild(options);
  if (result.status !== 0) {
    throw new Error(`child exited ${result.status}: ${result.stderr}`);
  }
  return JSON.parse(result.stdout) as T;
}
