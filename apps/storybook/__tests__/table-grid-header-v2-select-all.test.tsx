import { userEvent } from "storybook/test";
import { describe, expect, it } from "vitest";
import headerMeta, {
  SelectAllStates as selectAllStory,
} from "../stories/table-grid-header-v2.stories";
import { renderStoryWithoutPlay } from "./helpers/compose-story-without-play";

type StoryArgs = Partial<typeof selectAllStory.args>;

function renderHeader(extraArgs: StoryArgs = {}) {
  return renderStoryWithoutPlay(
    { ...selectAllStory, args: { ...selectAllStory.args, ...extraArgs } },
    headerMeta
  );
}

describe("TableGridHeaderV2 select-all", () => {
  it("toggles the whole selection on and back off through the header checkbox", async () => {
    const canvas = await renderHeader();
    const checkbox = canvas.getByRole("checkbox");
    expect(checkbox).toHaveAttribute("aria-checked", "false");

    await userEvent.click(checkbox);
    expect(canvas.getByRole("checkbox")).toHaveAttribute(
      "aria-checked",
      "true"
    );

    await userEvent.click(canvas.getByRole("checkbox"));
    expect(canvas.getByRole("checkbox")).toHaveAttribute(
      "aria-checked",
      "false"
    );
  });

  it("seeds a fully-selected count from the allSelected arg", async () => {
    const canvas = await renderHeader({ allSelected: true });
    expect(canvas.getByRole("checkbox")).toHaveAttribute(
      "aria-checked",
      "true"
    );
  });

  it("seeds a partial count from the someSelected arg and announces mixed", async () => {
    const canvas = await renderHeader({ someSelected: true });
    expect(canvas.getByRole("checkbox")).toHaveAttribute(
      "aria-checked",
      "mixed"
    );
  });
});
