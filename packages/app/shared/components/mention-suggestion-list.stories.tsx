import type { Meta, StoryObj } from "@storybook/react";
import { fn } from "storybook/test";
import type { MentionUser } from "../lib/mentions";
import {
  MentionSuggestionList,
  type MentionSuggestionListProps,
} from "./mention-suggestion-list";

const MEMBERS: MentionUser[] = [
  {
    id: "u1",
    firstName: "Annie",
    lastName: "Case",
    email: "annie@example.com",
    active: true,
  },
  {
    id: "u2",
    firstName: "Bo",
    lastName: "Diaz",
    email: "bo@example.com",
    active: true,
  },
  {
    id: "u3",
    firstName: null,
    lastName: null,
    email: "no-name@example.com",
    active: true,
  },
];

const TEXTAREA_ANCHOR = new DOMRect(24, 24, 320, 64);
const CARET_ANCHOR = new DOMRect(24, 24, 0, 18);

const meta = {
  title: "Composites/Shared/Activity/Mention Suggestion List",
  tags: ["experimental"],
  component: MentionSuggestionList,
  parameters: { layout: "fullscreen" },
  args: {
    suggestions: MEMBERS,
    anchorRect: TEXTAREA_ANCHOR,
    activeIndex: 0,
    onActiveIndexChange: fn(),
    onSelect: fn(),
  },
  argTypes: {
    suggestions: {
      control: "object",
      description: "The members listed, one row each, in order.",
    },
    anchorRect: {
      control: false,
      description:
        "A DOMRect, which no control can edit; each story sets the anchor.",
    },
    activeIndex: {
      control: { type: "number", min: 0 },
      description: "The keyboard-highlighted row.",
    },
    matchAnchorWidth: {
      control: "boolean",
      description: "Size the menu to the anchor's width; off for a caret.",
    },
    onActiveIndexChange: { control: false },
    onSelect: { control: false },
  },
  render: (args) => <AnchoredMenu {...args} />,
} satisfies Meta<typeof MentionSuggestionList>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const CaretListbox: Story = {
  args: {
    anchorRect: CARET_ANCHOR,
    activeIndex: 1,
    matchAnchorWidth: false,
  },
};

export const OpensAbove: Story = {
  render: (args) => (
    <AnchoredMenu
      {...args}
      anchorRect={new DOMRect(24, globalThis.innerHeight - 88, 320, 64)}
    />
  ),
};

export const LongText: Story = {
  args: {
    anchorRect: CARET_ANCHOR,
    matchAnchorWidth: false,
    suggestions: [
      {
        id: "u4",
        firstName: "Maximiliana Alexandrina",
        lastName: "Featherstonehaugh-Montgomery",
        email: "maximiliana.featherstonehaugh-montgomery@example.com",
        active: true,
      },
      ...MEMBERS,
    ],
  },
};

function AnchoredMenu(props: MentionSuggestionListProps) {
  const { anchorRect } = props;
  return (
    <>
      <div
        aria-hidden="true"
        className="fixed rounded-md border border-dashed"
        style={{
          left: anchorRect.left,
          top: anchorRect.top,
          width: Math.max(anchorRect.width, 1),
          height: anchorRect.height,
        }}
      />
      <MentionSuggestionList {...props} />
    </>
  );
}
