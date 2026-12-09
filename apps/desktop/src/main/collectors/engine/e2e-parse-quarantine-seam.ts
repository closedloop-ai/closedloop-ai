export const E2E_PARSE_QUARANTINE_ENV = "CLOSEDLOOP_E2E_PARSE_QUARANTINE";

export const E2E_PARSE_QUARANTINE_ENABLED_VALUE = "1";

export const E2E_POISON_TRANSCRIPT_MARKER = "closedloop-e2e-poison";

export const E2E_POISON_WORKER_CAPABILITY_ENV =
  "CLOSEDLOOP_E2E_PARSE_QUARANTINE_WORKER";

export const E2E_PARSE_QUARANTINE_CONFIG = {
  historicalParseTimeoutMs: 2000,
  parseQuarantineMaxAttempts: 1,
} as const;

export function isE2eParseQuarantineEnabled(
  env: NodeJS.ProcessEnv = process.env,
  isPackaged = true
): boolean {
  return (
    !isPackaged &&
    env[E2E_PARSE_QUARANTINE_ENV] === E2E_PARSE_QUARANTINE_ENABLED_VALUE
  );
}

export function isE2ePoisonSource(
  source: string,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return (
    env[E2E_POISON_WORKER_CAPABILITY_ENV] ===
      E2E_PARSE_QUARANTINE_ENABLED_VALUE &&
    source.includes(E2E_POISON_TRANSCRIPT_MARKER)
  );
}
