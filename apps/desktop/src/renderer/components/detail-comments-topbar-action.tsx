import { SessionCommentsPaneToggle } from "@repo/app/agents/components/detail/session-comments-pane-toggle";
import type { BranchCommentsControl } from "@repo/app/branches/components/branch-shell-view-props";
import { BranchCommentsPaneToggle } from "@repo/app/branches/components/comments/branch-comments-pane-toggle";

export function DetailCommentsTopbarAction({
  branchCommentsControl,
  branchId,
  sessionId,
}: Readonly<{
  branchCommentsControl: BranchCommentsControl;
  branchId: string | null;
  sessionId: string | null;
}>) {
  if (sessionId) {
    return <SessionCommentsPaneToggle />;
  }
  if (!branchId) {
    return null;
  }
  return (
    <BranchCommentsPaneToggle toggleRef={branchCommentsControl.toggleRef} />
  );
}
