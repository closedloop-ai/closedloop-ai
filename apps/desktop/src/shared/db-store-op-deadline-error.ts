export class DbStoreOpDeadlineError extends Error {
  readonly op: string;
  readonly deadlineMs: number;
  readonly elapsedMs: number;

  constructor(op: string, deadlineMs: number, elapsedMs: number) {
    super(
      `store op "${op}" did not answer within its ${deadlineMs}ms deadline (${elapsedMs}ms since it was posted); it may still be running and may still apply`
    );
    this.name = "DbStoreOpDeadlineError";
    this.op = op;
    this.deadlineMs = deadlineMs;
    this.elapsedMs = elapsedMs;
  }
}

export function isDbStoreOpDeadlineError(error: unknown): boolean {
  if (error instanceof DbStoreOpDeadlineError) {
    return true;
  }
  return error instanceof Error && error.name === "DbStoreOpDeadlineError";
}
