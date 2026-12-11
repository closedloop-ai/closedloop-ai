import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { TiptapEditor } from "./types";

export const inlineImageUploadPlaceholderKey = new PluginKey<DecorationSet>(
  "inlineImageUploadPlaceholder"
);

type InlineImageUploadPlaceholderAction =
  | { type: "add"; id: string; pos: number; label: string }
  | { type: "remove"; id: string };

/**
 * Build the ProseMirror plugin that tracks inline-image upload placeholders as
 * a decoration set. Kept as a standalone factory so the add/remove state
 * transitions can be exercised against a plain ProseMirror schema in tests
 * without instantiating the full editor.
 *
 * @internal
 */
export function createInlineImageUploadPlaceholderPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: inlineImageUploadPlaceholderKey,
    state: {
      init: () => DecorationSet.empty,
      apply(transaction, decorations) {
        let nextDecorations = decorations.map(
          transaction.mapping,
          transaction.doc
        );
        const action = transaction.getMeta(inlineImageUploadPlaceholderKey) as
          | InlineImageUploadPlaceholderAction
          | undefined;

        if (action?.type === "add") {
          const element = document.createElement("span");
          element.className = "inline-image-upload-placeholder";
          element.dataset.inlineImageUploadId = action.id;
          element.textContent = action.label;
          nextDecorations = nextDecorations.add(transaction.doc, [
            Decoration.widget(action.pos, element, { id: action.id }),
          ]);
        }

        if (action?.type === "remove") {
          nextDecorations = nextDecorations.remove(
            nextDecorations.find(
              undefined,
              undefined,
              (spec) => spec.id === action.id
            )
          );
        }

        return nextDecorations;
      },
    },
    props: {
      decorations(state) {
        return this.getState(state);
      },
    },
  });
}

export const InlineImageUploadPlaceholderExtension = Extension.create({
  name: "inlineImageUploadPlaceholder",

  addProseMirrorPlugins() {
    return [createInlineImageUploadPlaceholderPlugin()];
  },
});

export function findInlineImagePlaceholderPosition(
  editor: TiptapEditor,
  uploadId: string
): number | null {
  const decorations = inlineImageUploadPlaceholderKey.getState(editor.state);
  const placeholder = decorations
    ?.find(undefined, undefined, (spec) => spec.id === uploadId)
    .at(0);
  return placeholder?.from ?? null;
}
