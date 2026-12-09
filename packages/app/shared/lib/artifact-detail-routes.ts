export function getBranchRoute(branchId: string): string {
  return `/branches/${encodeURIComponent(branchId)}`;
}

export function getSessionRoute(sessionId: string): string {
  return `/sessions/${encodeURIComponent(sessionId)}`;
}
