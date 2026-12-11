import path from "node:path";
import { z } from "zod";

export const QUALIFICATION_DIR_ENV = "DESKTOP_E2E_COVERAGE_QUALIFICATION_DIR";
export const QUALIFICATION_KNOBS_ENV =
  "DESKTOP_E2E_COVERAGE_QUALIFICATION_KNOBS";
export const QUALIFICATION_ROOT_ENV = "DESKTOP_E2E_COVERAGE_QUALIFICATION_ROOT";

export const faultKnobsSchema = z
  .object({
    rejectStart: z.boolean(),
    startDelayMs: z.number().int().nonnegative(),
    deleteMainTakeFile: z.boolean(),
    truncateMainTakeFile: z.boolean(),
    unreadable: z.string(),
    skipFlush: z.boolean(),
    deleteAllMainFiles: z.boolean(),
  })
  .partial()
  .strict();
export type FaultKnobs = z.infer<typeof faultKnobsSchema>;

export function isQualificationLaunch(
  dir: string,
  env: NodeJS.ProcessEnv
): boolean {
  const root = env[QUALIFICATION_DIR_ENV];
  if (!root) {
    return false;
  }
  const rel = path.relative(path.resolve(root), path.resolve(dir));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

export function faultKnobsFor(dir: string, env: NodeJS.ProcessEnv): FaultKnobs {
  const raw = env[QUALIFICATION_KNOBS_ENV];
  if (!(raw && isQualificationLaunch(dir, env))) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { unreadable: raw.slice(0, 200) };
  }
  const knobs = faultKnobsSchema.safeParse(parsed);
  return knobs.success ? knobs.data : { unreadable: raw.slice(0, 200) };
}

export function checkoutRootFor(
  dir: string,
  env: NodeJS.ProcessEnv,
  checkoutRoot: string
): string {
  const root = env[QUALIFICATION_ROOT_ENV];
  return root && isQualificationLaunch(dir, env)
    ? path.resolve(root)
    : checkoutRoot;
}
