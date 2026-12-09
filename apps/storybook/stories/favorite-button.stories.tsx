import { FavoriteButton } from "@repo/design-system/components/ui/favorite-button";
import { FAVORITE_STAR_SELECTED_CLASS } from "@repo/design-system/lib/favorite-star";
import { remountKey } from "@repo/design-system/storybook/remount-key";
import type { Meta, StoryObj } from "@storybook/react";
import type { ComponentProps } from "react";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";

function FavoriteButtonStory({
  isFavorite,
  ...args
}: ComponentProps<typeof FavoriteButton>) {
  const [currentIsFavorite, setIsFavorite] = useState(isFavorite);
  return (
    <FavoriteButton
      {...args}
      isFavorite={currentIsFavorite}
      onToggle={setIsFavorite}
    />
  );
}

const meta = {
  title: "Primitives/Actions/Favorite Button",
  component: FavoriteButton,
  tags: ["stable", "autodocs"],
  parameters: {
    layout: "centered",
  },
  args: {
    isFavorite: false,
    size: "sm",
    isPending: false,
    disabled: false,
  },
  argTypes: {
    isFavorite: { description: "Selected: a gold, filled star." },
    isPending: {
      description: "Disables the button while a toggle is in flight.",
    },
    disabled: {
      description:
        "Unavailable for another reason, such as an archived project.",
    },
    size: { control: "inline-radio", options: ["sm", "default"] },
    onToggle: { control: false },
  },
  render: (args) => (
    <FavoriteButtonStory key={remountKey(args.isFavorite)} {...args} />
  ),
} satisfies Meta<typeof FavoriteButton>;

export default meta;

type Story = StoryObj<typeof meta>;

function starOf(canvasElement: HTMLElement, name: string) {
  const button = within(canvasElement).getByRole("button", { name });
  const star = button.querySelector("svg");
  if (!star) {
    throw new Error("The favorite button renders no star");
  }
  return { button, star };
}

export const Unselected: Story = {
  play: async ({ canvasElement }) => {
    const { button, star } = starOf(canvasElement, "Add to favorites");
    for (const cls of FAVORITE_STAR_SELECTED_CLASS.split(" ")) {
      await expect(star).not.toHaveClass(cls);
    }
    await userEvent.click(button);
    const selected = starOf(canvasElement, "Remove from favorites");
    await expect(selected.star).toHaveClass(
      ...FAVORITE_STAR_SELECTED_CLASS.split(" ")
    );
  },
};

export const Selected: Story = {
  args: {
    isFavorite: true,
  },
  play: async ({ canvasElement }) => {
    const { star } = starOf(canvasElement, "Remove from favorites");
    await expect(star).toHaveClass(...FAVORITE_STAR_SELECTED_CLASS.split(" "));
  },
};

export const Pending: Story = {
  args: {
    isFavorite: true,
    isPending: true,
  },
};

export const Disabled: Story = {
  args: {
    disabled: true,
  },
  play: async ({ canvasElement }) => {
    const { button } = starOf(canvasElement, "Add to favorites");
    await expect(button).toBeDisabled();
  },
};

export const DefaultSize: Story = {
  args: {
    size: "default",
  },
};

export const CustomLabels: Story = {
  args: {
    addLabel: "Pin artifact",
    removeLabel: "Unpin artifact",
  },
};
