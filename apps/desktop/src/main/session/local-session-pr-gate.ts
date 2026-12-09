let resolveGate: () => boolean = () => false;

export function setLocalSessionAuthoredPrGateResolver(
  resolver: () => boolean
): void {
  resolveGate = resolver;
}

export function isLocalSessionAuthoredPrGateEnabled(): boolean {
  try {
    return resolveGate();
  } catch {
    return false;
  }
}
