import { composeStory } from "@storybook/react";
import { userEvent, within } from "storybook/test";
import { describe, expect, it } from "vitest";
import commentComposerMeta, {
  InlineEdit as inlineEditStory,
} from "../stories/comment-composer.stories";

const InlineEdit = composeStory(inlineEditStory, commentComposerMeta);

const InlineEditWithoutDefault = composeStory(
  {
    ...inlineEditStory,
    args: { ...inlineEditStory.args, defaultValue: undefined },
  },
  commentComposerMeta
);

const EDIT_LABEL = "Edit comment";
const CANCEL_LABEL = "Cancel";
const SEEDED_TEXT =
  "The error handling still needs a user-facing fallback for timeout cases.";
const TYPED_TEXT = " And a retry.";
const CASE_TIMEOUT_MS = 20_000;

function editor(): HTMLTextAreaElement {
  return within(document.body).getByLabelText(
    EDIT_LABEL
  ) as HTMLTextAreaElement;
}

async function cancel() {
  await userEvent.click(
    within(document.body).getByRole("button", { name: CANCEL_LABEL })
  );
}

describe("comment composer InlineEdit story", () => {
  it(
    "drops the typed draft for the story's default text when cancelling",
    async () => {
      await InlineEdit.run();
      expect(editor().value).toBe("");

      await userEvent.type(editor(), TYPED_TEXT);
      expect(editor().value).toBe(TYPED_TEXT);

      await cancel();
      expect(editor().value).toBe(SEEDED_TEXT);
    },
    CASE_TIMEOUT_MS
  );

  it(
    "clears the draft when the story declares no default text",
    async () => {
      await InlineEditWithoutDefault.run();
      expect(editor().value).toBe("");

      await userEvent.type(editor(), TYPED_TEXT);
      expect(editor().value).toBe(TYPED_TEXT);

      await cancel();
      expect(editor().value).toBe("");
    },
    CASE_TIMEOUT_MS
  );
});
