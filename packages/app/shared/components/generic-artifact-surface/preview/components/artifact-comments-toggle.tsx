"use client";

import { CommentsPaneToggleLabel } from "@repo/app/shared/components/comments/comments-pane-toggle";
import { Button } from "@repo/design-system/components/ui/button";
import { PanelRightIcon } from "lucide-react";

export function ArtifactCommentsToggle({
  closeLabel = CommentsPaneToggleLabel.Hide,
  onToggle,
  open,
  openLabel = CommentsPaneToggleLabel.Show,
}: {
  closeLabel?: string;
  onToggle: () => void;
  open: boolean;
  openLabel?: string;
}) {
  return (
    <Button
      aria-label={open ? closeLabel : openLabel}
      aria-pressed={open}
      onClick={onToggle}
      size="icon-sm"
      type="button"
      variant="ghost"
    >
      <PanelRightIcon aria-hidden />
    </Button>
  );
}
