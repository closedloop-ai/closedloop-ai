const NON_ERROR_THROWN_NAME = "NonErrorThrown";

export function toReportableError(
  thrown: unknown
): Error & { digest?: string } {
  if (thrown instanceof Error) {
    return thrown;
  }

  const error = new Error(
    `Non-Error value thrown (${describeThrownType(thrown)})`
  );
  error.name = NON_ERROR_THROWN_NAME;
  return error;
}

function describeThrownType(thrown: unknown): string {
  return thrown === null ? "null" : typeof thrown;
}
