"use client";

import {
  EditorWithAnchoredComments,
  type EditorWithAnchoredCommentsProps,
} from "./editor-with-anchored-comments";

export function CollaborativeEditorBody(
  props: Readonly<EditorWithAnchoredCommentsProps>
) {
  return <EditorWithAnchoredComments {...props} />;
}
