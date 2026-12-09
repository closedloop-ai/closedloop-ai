import { composeStory } from "@storybook/react";
import { within } from "storybook/test";

type ComposeStoryParameters = Parameters<typeof composeStory>;

export async function renderStoryWithoutPlay(
  story: ComposeStoryParameters[0],
  meta: ComposeStoryParameters[1]
) {
  const Story = composeStory({ ...story, play: undefined }, meta);
  await Story.run();
  return within(document.body);
}
