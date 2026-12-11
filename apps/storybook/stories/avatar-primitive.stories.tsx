import type { AvatarSize } from "@repo/design-system/components/ui/avatar";
import {
  PersonAvatar,
  PersonOverflowChip,
  PersonOverflowChipAccessibility,
} from "@repo/design-system/components/ui/person-avatar";
import type { Meta, StoryObj } from "@storybook/react";
import { Cog } from "lucide-react";
import { expect, within } from "storybook/test";

const SIZES: readonly AvatarSize[] = [
  "2xs",
  "xs",
  "sm",
  "md",
  "lg",
  "xl",
  "2xl",
];

const PHOTO_URL =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' fill='%23e9d5c4'/%3E%3Ccircle cx='32' cy='25' r='11' fill='%23356b62'/%3E%3Cpath d='M10 64c3-16 11-23 22-23s19 7 22 23' fill='%23356b62'/%3E%3C/svg%3E";
const FAILED_PHOTO_URL = "data:image/png;base64,broken";
const ONLY_A = /^A$/;
const OVERFLOW_PEOPLE = [{ name: "Blake Diaz" }, { name: "Casey Ford" }];
const OVERFLOW_NAMES = "Blake Diaz, Casey Ford";

const meta = {
  title: "Primitives/Data Display/Avatar",
  component: PersonAvatar,
  tags: ["stable", "autodocs"],
  parameters: { layout: "centered" },
  args: {
    name: "Avery Carter",
    ariaLabel: "Avery Carter",
    role: "img",
    size: "md",
    online: false,
  },
  argTypes: {
    size: {
      control: "select",
      options: ["2xs", "xs", "sm", "md", "lg", "xl", "2xl"],
      table: { category: "Size" },
    },
    online: { control: "boolean", table: { category: "Status" } },
    name: { control: "text", table: { category: "Identity" } },
    avatarUrl: { control: "text", table: { category: "Image" } },
    initials: { control: "text", table: { category: "Identity" } },
    ariaLabel: { control: "text", table: { category: "Accessibility" } },
    decorative: { control: "boolean", table: { category: "Accessibility" } },
    imageAlt: { control: "text", table: { category: "Accessibility" } },
    className: { control: false, table: { category: "Appearance" } },
    imageClassName: { control: false, table: { category: "Appearance" } },
    fallbackClassName: { control: false, table: { category: "Appearance" } },
    role: { control: false, table: { category: "Accessibility" } },
    fallback: { control: false, table: { category: "Identity" } },
  },
} satisfies Meta<typeof PersonAvatar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("img")).toHaveTextContent(
      ONLY_A
    );
  },
};

export const Photo: Story = { args: { avatarUrl: PHOTO_URL } };

export const FailedPhoto: Story = { args: { avatarUrl: FAILED_PHOTO_URL } };

export const Online: Story = { args: { online: true } };

export const OneInitial: Story = {
  args: { initials: "AC" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("img")).toHaveTextContent(
      ONLY_A
    );
  },
};

export const GlyphFallback: Story = {
  args: { fallback: <Cog aria-hidden className="size-4" /> },
  play: async ({ canvasElement }) => {
    const avatar = within(canvasElement).getByRole("img");
    await expect(avatar.querySelector("svg")).not.toBeNull();
    await expect(avatar).not.toHaveTextContent(ONLY_A);
  },
};

export const OverflowChip: Story = {
  render: (args) => (
    <div className="flex items-center -space-x-1">
      <PersonAvatar {...args} />
      <PersonOverflowChip
        accessibility={PersonOverflowChipAccessibility.Named}
        className="flex size-8 items-center justify-center rounded-full border-2 border-background bg-muted font-medium text-xs"
        people={OVERFLOW_PEOPLE}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("img", { name: OVERFLOW_NAMES })
    ).toHaveTextContent("+2");
  },
};

export const AllSizes: Story = {
  render: (args) => (
    <div className="flex flex-col gap-8">
      {[
        { avatarUrl: PHOTO_URL, online: false },
        { avatarUrl: PHOTO_URL, online: true },
        { avatarUrl: undefined, online: false },
        { avatarUrl: undefined, online: true },
      ].map((row) => (
        <div
          className="flex items-end gap-6"
          key={`${row.avatarUrl ? "photo" : "letter"}-${row.online}`}
        >
          {SIZES.map((size) => (
            <PersonAvatar {...args} {...row} key={size} size={size} />
          ))}
        </div>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const avatars = within(canvasElement).getAllByRole("img");
    await expect(avatars).toHaveLength(SIZES.length * 4);
    await expect(avatars[0]).toHaveClass("size-4");
    await expect(avatars[SIZES.length - 1]).toHaveClass("size-16");
  },
};

export const InPersonRow: Story = {
  args: { ariaLabel: undefined, decorative: true, role: undefined },
  render: (args) => (
    <div className="flex flex-col gap-4">
      {(["sm", "md", "lg", "xl"] as const).map((size) => (
        <div className="flex items-center gap-3" key={size}>
          <PersonAvatar {...args} size={size} />
          <div className="leading-tight">
            <p className="font-medium text-sm">{args.name}</p>
            <p className="text-muted-foreground text-xs">avery@example.com</p>
          </div>
        </div>
      ))}
    </div>
  ),
};

export const Dark: Story = {
  ...AllSizes,
  globals: { theme: "dark" },
};
