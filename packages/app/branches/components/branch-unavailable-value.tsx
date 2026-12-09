export const BRANCH_UNAVAILABLE_LABEL = "Unavailable";

export function BranchUnavailableValue() {
  return (
    <span className="text-muted-foreground text-xs">
      {BRANCH_UNAVAILABLE_LABEL}
    </span>
  );
}
