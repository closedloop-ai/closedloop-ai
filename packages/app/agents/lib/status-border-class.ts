export function statusBorderClass(
  isWaiting: boolean,
  isRunning: boolean
): string {
  if (isWaiting) {
    return "border-l-2 border-l-warning";
  }
  if (isRunning) {
    return "border-l-2 border-l-success";
  }
  return "border-border/80";
}
