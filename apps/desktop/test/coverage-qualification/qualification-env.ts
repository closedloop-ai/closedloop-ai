import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  QUALIFICATION_DIR_ENV,
  QUALIFICATION_ROOT_ENV,
} from "../e2e/helpers/desktop-e2e-coverage-qualification";

export const QUALIFICATION_SUITE_DIR = path.dirname(
  fileURLToPath(import.meta.url)
);
export const FIXTURE_SOURCE_DIR = path.join(QUALIFICATION_SUITE_DIR, "fixture");
export const QUALIFICATION_CONFIG_FILE = path.resolve(
  QUALIFICATION_SUITE_DIR,
  "../../playwright.coverage-qualification.config.ts"
);
export const INSTRUMENT_HELPERS_DIR = path.resolve(
  QUALIFICATION_SUITE_DIR,
  "../e2e/helpers"
);
const INSTRUMENT_FILE_PREFIX = "desktop-e2e-coverage";
export const QUALIFICATION_WORKERS_ENV =
  "DESKTOP_E2E_COVERAGE_QUALIFICATION_WORKERS";
export const QUALIFICATION_REPEATS_ENV =
  "DESKTOP_E2E_COVERAGE_QUALIFICATION_REPEATS";
export const CONSUMER_FIXTURES_ENV =
  "DESKTOP_E2E_COVERAGE_QUALIFICATION_CONSUMER_FIXTURES";
export const KEEP_RAW_ENV = "DESKTOP_E2E_COVERAGE_QUALIFICATION_KEEP_RAW";
export const PRODUCTION_COVERAGE_DIR_ENV = "DESKTOP_E2E_COVERAGE_DIR";
export const RECEIPT_FILE = "qualification.json";

export function stagingPaths(root: string) {
  const dist = path.join(root, "apps", "desktop", "dist");
  return {
    dist,
    fixture: path.join(dist, "coverage-qualification"),
    renderer: path.join(dist, "renderer"),
    distMain: path.join(dist, "main"),
    tools: path.join(root, "tools"),
  };
}

export type QualificationDirs = { dir: string; root: string };

export function qualificationDirs(
  env: NodeJS.ProcessEnv = process.env
): QualificationDirs {
  const dir = env[QUALIFICATION_DIR_ENV];
  const root = env[QUALIFICATION_ROOT_ENV];
  if (!(dir && root)) {
    throw new Error(
      `${QUALIFICATION_DIR_ENV} and ${QUALIFICATION_ROOT_ENV} are unset: run the rows through playwright.coverage-qualification.config.ts`
    );
  }
  return { dir, root };
}

export function positiveIntFromEnv(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number
): number {
  const value = Number(env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        out.push(path.relative(dir, full).split(path.sep).join("/"));
      }
    }
  };
  walk(dir);
  return out.sort();
}

export function instrumentHelperFiles(
  dir: string = INSTRUMENT_HELPERS_DIR
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of fs.readdirSync(dir).sort()) {
    if (name.startsWith(INSTRUMENT_FILE_PREFIX)) {
      out[`apps/desktop/test/e2e/helpers/${name}`] = path.join(dir, name);
    }
  }
  return out;
}
