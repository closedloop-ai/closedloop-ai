export function cloudConnectionDroppedError(reason: string): string {
  return `Cloud socket disconnected: ${reason}`;
}

export function cloudConnectionFailedError(message: string): string {
  return `Cloud socket connection failed: ${message}`;
}
