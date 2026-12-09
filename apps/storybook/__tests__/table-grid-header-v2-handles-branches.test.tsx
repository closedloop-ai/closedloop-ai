import { composeStory } from "@storybook/react";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import handlesMeta, {
  AtMinimumWidth as atMinimumWidthStory,
  CorruptPersistedWidth as corruptPersistedWidthStory,
  KeyboardResize as keyboardResizeStory,
} from "../stories/table-grid-header-v2-handles.stories";

const STORIES = [
  ["KeyboardResize", keyboardResizeStory],
  ["AtMinimumWidth", atMinimumWidthStory],
  ["CorruptPersistedWidth", corruptPersistedWidthStory],
] as const;

describe("Table Grid Header V2 Handles resize stories without a label arg", () => {
  it.each(STORIES)(
    "%s falls back to the story's own column label and its play still passes",
    async (_name, story) => {
      const Story = composeStory(story, handlesMeta);
      const { container } = render(<Story label={undefined} />);
      await Story.play?.({ canvasElement: container });
      expect(container.textContent).toContain(story.args?.label);
    }
  );
});
