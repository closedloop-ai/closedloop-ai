// gardener-support: test and story data, not shipped
"use client";

import { Button } from "@repo/design-system/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { MessageSquarePlusIcon } from "lucide-react";

export function AddCommentButton({
  onAddComment,
}: Readonly<{ onAddComment: () => void }>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label="Add comment"
          onClick={onAddComment}
          onMouseDown={(event) => event.preventDefault()}
          size="icon-sm"
          variant="outline"
        >
          <MessageSquarePlusIcon aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Add comment</TooltipContent>
    </Tooltip>
  );
}
