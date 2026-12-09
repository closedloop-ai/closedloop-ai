import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within } from "storybook/test";
import type { FixtureRoute } from "../../shared/storybook/fixture-fetch";
import { artifactFavoriteKeys } from "../hooks/artifact-favorite-keys";
import { FavoriteButton } from "./favorite-button";

const ADD_LABEL = "Add to favorites";
const REMOVE_LABEL = "Remove from favorites";

const SEEDED_FAVORITES = [{ id: "artifact-1", name: "Saved artifact" }];

let favoriteIds = new Set<string>();

function resetFavorites(): void {
  favoriteIds = new Set(SEEDED_FAVORITES.map((favorite) => favorite.id));
}

resetFavorites();

function artifactIdFromPath(pathname: string): string {
  return pathname.split("/")[2] ?? "";
}

const favoriteRoutes: FixtureRoute[] = [
  {
    method: "GET",
    path: "/artifacts/favorites",
    respond: () =>
      [...favoriteIds].map((id) => ({
        id,
        name: id === "artifact-1" ? "Saved artifact" : `Artifact ${id}`,
      })),
  },
  {
    method: "POST",
    path: "/artifacts/*",
    respond: ({ pathname }) => {
      favoriteIds.add(artifactIdFromPath(pathname));
      return { favorited: true };
    },
  },
  {
    method: "DELETE",
    path: "/artifacts/*",
    respond: ({ pathname }) => {
      favoriteIds.delete(artifactIdFromPath(pathname));
      return { favorited: false };
    },
  },
];

const meta: Meta<typeof FavoriteButton> = {
  title: "Composites v1.0/Documents/Favorite Button",
  tags: ["deprecated"],
  component: FavoriteButton,
  parameters: {
    appCore: {
      apiRoutes: favoriteRoutes,
      queryData: [[artifactFavoriteKeys.list(), SEEDED_FAVORITES]],
    },
  },
};

export default meta;

type Story = StoryObj<typeof meta>;

export const Favorited: Story = {
  args: { artifactId: "artifact-1" },
  play: async ({ canvasElement }) => {
    resetFavorites();
    const canvas = within(canvasElement);

    await userEvent.click(
      await canvas.findByRole("button", { name: REMOVE_LABEL })
    );

    await expect(
      await canvas.findByRole("button", { name: ADD_LABEL })
    ).toBeVisible();
    expect(favoriteIds.has("artifact-1")).toBe(false);
  },
};

export const NotFavorited: Story = {
  args: { artifactId: "artifact-2" },
  play: async ({ canvasElement }) => {
    resetFavorites();
    const canvas = within(canvasElement);

    await userEvent.click(
      await canvas.findByRole("button", { name: ADD_LABEL })
    );

    await expect(
      await canvas.findByRole("button", { name: REMOVE_LABEL })
    ).toBeVisible();
    expect(favoriteIds.has("artifact-2")).toBe(true);
  },
};
