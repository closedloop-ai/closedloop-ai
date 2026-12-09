import { DESKTOP_SMOKE_SPECS } from "./e2e-smoke-specs.ts";

const SPEC_BASENAME = /^[A-Za-z0-9._-]+\.spec\.ts$/;

const LIST_SEPARATOR = /\s+/;

const REGEX_METACHARACTER = /[.*+?^${}()|[\]\\]/g;

export type SelectionEnv = {
  readonly smokeTag?: string;
  readonly changedSpecs?: string;
};

export function selectedSpecFiles(
  env: SelectionEnv
): readonly string[] | undefined {
  if (!env.smokeTag?.trim()) {
    return undefined;
  }

  const changed = (env.changedSpecs ?? "")
    .split(LIST_SEPARATOR)
    .filter((entry) => entry.length > 0);

  if (changed.some((entry) => !SPEC_BASENAME.test(entry))) {
    return undefined;
  }

  const smoke = DESKTOP_SMOKE_SPECS.map((spec) => spec.file);
  const union = [...new Set([...smoke, ...changed])];

  return union.length > 0 ? union : undefined;
}

export function selectionGrep(env: SelectionEnv): RegExp | undefined {
  const files = selectedSpecFiles(env);
  if (!files) {
    return undefined;
  }

  const alternation = files.map(escapeForRegex).join("|");
  return new RegExp(`(^|[\\s›/])(${alternation})(\\s|$|:)`);
}

export function selectionFromEnv(
  env: NodeJS.ProcessEnv = process.env
): RegExp | undefined {
  return selectionGrep({
    smokeTag: env.DESKTOP_E2E_SMOKE_TAG,
    changedSpecs: env.DESKTOP_E2E_CHANGED_SPECS,
  });
}

function escapeForRegex(value: string): string {
  return value.replace(REGEX_METACHARACTER, String.raw`\$&`);
}

export function shardFromEnv(
  env: NodeJS.ProcessEnv = process.env
): { current: number; total: number } | null {
  const match = SHARD_PATTERN.exec(env.DESKTOP_E2E_SHARD?.trim() ?? "");
  if (!match) {
    return null;
  }
  const current = Number(match[1]);
  const total = Number(match[2]);
  return current >= 1 && current <= total ? { current, total } : null;
}

export function workersFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.DESKTOP_E2E_WORKERS?.trim() ?? "";
  const workers = WORKERS_PATTERN.test(raw) ? Number(raw) : Number.NaN;
  return workers >= 1 && workers <= MAX_WORKERS ? workers : DEFAULT_WORKERS;
}

const SHARD_PATTERN = /^(\d{1,3})\/(\d{1,3})$/;
const WORKERS_PATTERN = /^[1-9]\d?$/;
const DEFAULT_WORKERS = 2;
export const MAX_WORKERS = 14;
