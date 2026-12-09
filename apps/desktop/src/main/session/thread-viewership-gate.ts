let resolveGate: () => boolean = () => false;

export function setThreadViewershipSignalResolver(
  resolver: () => boolean
): void {
  resolveGate = resolver;
}

export function isThreadViewershipSignalEnabled(): boolean {
  try {
    return resolveGate();
  } catch {
    return false;
  }
}
