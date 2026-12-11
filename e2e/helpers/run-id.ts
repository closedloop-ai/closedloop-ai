export const E2E_RUN_ID_ENV = "E2E_RUN_ID";

const RUN_ID_PREFIX = "run";

export function createE2eRunId(): string {
  return `${RUN_ID_PREFIX}${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
}

export function getE2eRunId(): string | undefined {
  const value = process.env[E2E_RUN_ID_ENV];
  return value && value.length > 0 ? value : undefined;
}
