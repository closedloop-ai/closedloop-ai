const BROKEN_PIPE_CODES = new Set([
  "EPIPE",
  "EBADF",
  "ERR_STREAM_DESTROYED",
  "ERR_STREAM_WRITE_AFTER_END",
]);

export function isBrokenPipeError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && BROKEN_PIPE_CODES.has(code);
}

export type OutputStreamState = {
  destroyed?: boolean;
  writable?: boolean;
  writableEnded?: boolean;
};

export function isOutputStreamClosed(
  stream: OutputStreamState | null | undefined
): boolean {
  if (!stream) {
    return false;
  }
  return (
    stream.destroyed === true ||
    stream.writableEnded === true ||
    stream.writable === false
  );
}

export function isOutputStreamBrokenPipeError(
  error: unknown,
  streams: readonly (OutputStreamState | null | undefined)[]
): boolean {
  return isBrokenPipeError(error) && streams.some(isOutputStreamClosed);
}
