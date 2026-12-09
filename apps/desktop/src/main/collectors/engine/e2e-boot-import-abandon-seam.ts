import { DbHostExitError } from "../../../shared/db-host-exit-error.js";

export const E2E_BOOT_IMPORT_ABANDON_ENV =
  "CLOSEDLOOP_E2E_BOOT_IMPORT_ABANDON_PASSES";

export const E2E_BOOT_IMPORT_ABANDON_MAX_PASSES = 16;

const INJECTED_EXIT_CODE = 0;

export type E2eAbandonHistoricalPass = (collectorKey: string) => void;

export function e2eBootImportAbandonPasses(
  env: NodeJS.ProcessEnv = process.env,
  isPackaged = true
): number | null {
  if (isPackaged) {
    return null;
  }
  const raw = env[E2E_BOOT_IMPORT_ABANDON_ENV];
  if (raw === undefined || !STRICT_POSITIVE_INTEGER.test(raw)) {
    return null;
  }
  const passes = Number(raw);
  return passes <= E2E_BOOT_IMPORT_ABANDON_MAX_PASSES ? passes : null;
}

export function createE2eBootImportAbandonFault(
  passes: number
): E2eAbandonHistoricalPass {
  const remainingByKey = new Map<string, number>();
  return (collectorKey: string) => {
    const remaining = remainingByKey.get(collectorKey) ?? passes;
    if (remaining <= 0) {
      return;
    }
    remainingByKey.set(collectorKey, remaining - 1);
    throw new DbHostExitError(
      INJECTED_EXIT_CODE,
      true,
      `db-host exited (code: ${INJECTED_EXIT_CODE}) — injected for ${collectorKey} by ${E2E_BOOT_IMPORT_ABANDON_ENV}, ${remaining - 1} injection(s) left`
    );
  };
}

const STRICT_POSITIVE_INTEGER = /^[1-9]\d*$/;
