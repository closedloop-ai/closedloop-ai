"use client";

import { useCopyWebLink } from "@repo/app/shared/hooks/use-copy-web-link";
import { LinkIcon } from "lucide-react";
import { COPY_COMMENT_LINK_LABEL } from "./comment-control-labels";
import { IconAction } from "./comments-pane-icon-action";

export function CopyCommentLinkAction({ href }: Readonly<{ href: string }>) {
  const copy = useCopyWebLink(href);
  if (!copy) {
    return null;
  }
  return (
    <IconAction label={COPY_COMMENT_LINK_LABEL} onClick={copy}>
      <LinkIcon aria-hidden className="size-3.5" />
    </IconAction>
  );
}
