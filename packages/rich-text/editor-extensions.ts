import { createDocumentExtensions } from "@repo/document-schema/extensions";
import type { AnyExtension } from "@tiptap/core";
import { Placeholder } from "@tiptap/extension-placeholder";
import { InlineImageExtension } from "./inline-image-extension";
import { InlineImageUploadPlaceholderExtension } from "./inline-image-upload-placeholder";
import { MermaidExtension } from "./mermaid-extension";

type EditorExtensionsOptions = {
  placeholder?: string;
  collaborationExtension?: AnyExtension;
};

export function createEditorExtensions({
  placeholder,
  collaborationExtension,
}: EditorExtensionsOptions) {
  return [
    ...createDocumentExtensions({
      mermaidNode: MermaidExtension,
      inlineImageNode: InlineImageExtension,
      undoRedo: !collaborationExtension,
      commentMarks: collaborationExtension !== undefined,
    }),
    Placeholder.configure({
      placeholder,
      showOnlyWhenEditable: false,
    }),
    InlineImageUploadPlaceholderExtension,
    ...(collaborationExtension ? [collaborationExtension] : []),
  ];
}
