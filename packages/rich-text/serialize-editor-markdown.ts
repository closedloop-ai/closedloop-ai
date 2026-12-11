import { Editor } from "@tiptap/core";
import { createEditorExtensions } from "./editor-extensions";

export function serializeEditorMarkdown(markdown: string): string {
  const editor = new Editor({
    content: markdown,
    contentType: "markdown",
    extensions: createEditorExtensions({}),
  });
  try {
    return editor.getMarkdown();
  } finally {
    editor.destroy();
  }
}
