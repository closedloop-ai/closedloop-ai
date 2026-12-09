import { composeStory } from "@storybook/react";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import headerV2Meta, {
  KeyboardActiveColumn as keyboardActiveColumnStory,
} from "../stories/table-grid-header-v2.stories";

const UNREACHABLE_STATUS = /tabbing never reached the Status sort control/;
const FOCUSABLE_SELECTOR = "button, [tabindex], input, a[href]";

describe("Table Grid Header V2 KeyboardActiveColumn tab loop", () => {
  it("keeps tabbing past an earlier focus stop until it reaches Status", async () => {
    const Story = composeStory(keyboardActiveColumnStory, headerV2Meta);
    const { container } = render(
      <div>
        <button type="button">Before the header</button>
        <Story />
      </div>
    );
    await Story.play?.({ canvasElement: container });
  });

  it("throws when nothing in the document can take focus", async () => {
    const Story = composeStory(keyboardActiveColumnStory, headerV2Meta);
    const { container } = render(<Story />);
    for (const element of container.querySelectorAll<HTMLElement>(
      FOCUSABLE_SELECTOR
    )) {
      element.setAttribute("tabindex", "-1");
    }
    await expect(Story.play?.({ canvasElement: container })).rejects.toThrow(
      UNREACHABLE_STATUS
    );
  });
});
