export class DbHostExitError extends Error {
  readonly exitCode: number | null;
  readonly restartScheduled: boolean;

  constructor(
    exitCode: number | null,
    restartScheduled: boolean,
    message: string
  ) {
    super(message);
    this.name = "DbHostExitError";
    this.exitCode = exitCode;
    this.restartScheduled = restartScheduled;
  }
}

const MAX_CAUSE_DEPTH = 3;

export function findDbHostExitError(error: unknown): DbHostExitError | null {
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth++) {
    if (current instanceof DbHostExitError) {
      return current;
    }
    if (!(current instanceof Error)) {
      return null;
    }
    current = current.cause;
  }
  return null;
}

export function isRecoverableDbHostExitError(error: unknown): boolean {
  return findDbHostExitError(error)?.restartScheduled === true;
}

export function isUnrecoverableDbHostExitError(error: unknown): boolean {
  return findDbHostExitError(error)?.restartScheduled === false;
}
