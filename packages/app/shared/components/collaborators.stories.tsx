import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { type CollaboratorPerson, Collaborators } from "./collaborators";

const PHOTO_SRC =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1' height='1'%3E%3C/svg%3E";

const THREE: CollaboratorPerson[] = [
  { key: "morgan", name: "Morgan Fixture" },
  { key: "pascoe", name: "Pascoe Fixture" },
  { key: "sam", name: "Sam Fixture" },
];
const SIX: CollaboratorPerson[] = [
  ...THREE,
  { key: "alice", name: "Alice Fixture" },
  { key: "dana", name: "Dana Fixture" },
  { key: "jordan", name: "Jordan Fixture" },
];

const meta = {
  title: "Composites v1.0/App Shell/Collaborators",
  component: Collaborators,
  tags: ["deprecated", "autodocs"],
  parameters: { controls: { disable: true }, layout: "padded" },
  args: { people: THREE },
} satisfies Meta<typeof Collaborators>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("img", {
        name: "Morgan Fixture, Pascoe Fixture, Sam Fixture",
      })
    ).toBeInTheDocument();
  },
};

export const Overflow: Story = { args: { people: SIX } };

export const DuplicateIdentity: Story = {
  args: {
    people: [
      ...THREE,
      { key: "morgan", name: "Morgan Fixture" },
      { key: "alex-one", name: "Alex Smith" },
      { key: "alex-two", name: "Alex Smith" },
    ],
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("img", {
        name: "Morgan Fixture, Pascoe Fixture, Sam Fixture, Alex Smith, Alex Smith",
      })
    ).toBeInTheDocument();
    await expect(within(canvasElement).getByText("+2")).toBeInTheDocument();
  },
};

export const One: Story = { args: { people: THREE.slice(0, 1) } };

export const WithPhotos: Story = {
  args: {
    people: [
      { avatarUrl: PHOTO_SRC, key: "morgan", name: "Morgan Fixture" },
      { key: "sam", name: "Sam Fixture" },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("img", { name: "Morgan Fixture, Sam Fixture" })
    ).toBeInTheDocument();
    await expect(canvas.getByText("S")).toBeInTheDocument();
  },
};

export const Empty: Story = { args: { people: [] } };
