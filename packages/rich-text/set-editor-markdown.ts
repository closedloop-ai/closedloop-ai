import type { Editor } from "@tiptap/react";

export function setEditorMarkdown(editor: Editor | null, markdown: string) {
  if (editor) {
    queueMicrotask(() => {
      if (!editor.isDestroyed) {
        editor.commands.setContent(markdown, { contentType: "markdown" });
      }
    });
  }
}
