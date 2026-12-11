"use client";

import { useArtifactDetailContentOnly } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-content-only";
import { RichTextToolbar } from "@repo/rich-text/rich-text-toolbar";
import type { ComponentProps } from "react";
import { useOptionalUnifiedCommentSourceContext } from "./feed-sidebar/sources/unified-comment-source-provider";

export function DocumentRichTextToolbar(
  props: Readonly<ComponentProps<typeof RichTextToolbar>>
) {
  const unifiedComments = useOptionalUnifiedCommentSourceContext();
  const contentOnly = useArtifactDetailContentOnly();
  return (
    <RichTextToolbar
      {...props}
      onAddComment={
        contentOnly
          ? undefined
          : (unifiedComments?.commentOnSelection ?? props.onAddComment)
      }
    />
  );
}
