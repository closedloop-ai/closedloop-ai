import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SESSION_STATUS_LABELS } from "@repo/api/src/types/session-status-display";
import { GroupSectionHeader } from "@repo/design-system/components/ui/group-section-header";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import {
  buildSessionGroups,
  SESSION_GROUP_BY_LABELS,
  SessionGroupBy,
} from "../../lib/session-grouping";
import { SESSION_GROUP_ICONS } from "./session-group-icons";
import { createSessionTableRowFixture } from "./session-list-fixtures";

const meta = {
  title: "Primitives v1.0/Data Display/Session Group Icons",
  component: GroupSectionHeader,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: {
    icon: SESSION_GROUP_ICONS[SessionGroupBy.Status],
    isOpen: true,
    label: SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE],
    onToggle: fn(),
  },
} satisfies Meta<typeof GroupSectionHeader>;

export default meta;

type Story = StoryObj<typeof meta>;

const BANDED_ROWS = [
  createSessionTableRowFixture({
    harness: "claude",
    id: "ses-active",
    name: "agent/refactor-auth-guard",
    status: SESSION_STATUS.ACTIVE,
    user: { id: "user-1", name: "Daveth Oakhurst" },
  }),
  createSessionTableRowFixture({
    harness: "codex",
    id: "ses-failed",
    name: "agent/migrate-session-status",
    status: SESSION_STATUS.ERROR,
    user: { id: "user-2", name: "Priya Raman" },
  }),
  createSessionTableRowFixture({
    harness: "Claude",
    id: "ses-stale",
    name: "agent/backfill-golden-sessions",
    status: "stale",
    user: { id: "user-1", name: "Daveth Oakhurst" },
  }),
  createSessionTableRowFixture({
    harness: "",
    id: "ses-unattributed",
    name: "agent/nightly-review-crew",
    status: "waiting",
    user: null,
  }),
];

const BANDED_DIMENSIONS = [
  SessionGroupBy.Status,
  SessionGroupBy.Harness,
  SessionGroupBy.Owner,
] as const;

const COLLAPSED_BAND_LABEL = SESSION_STATUS_LABELS[SESSION_STATUS.INACTIVE];

export const Status: Story = {};

export const Harness: Story = {
  args: {
    icon: SESSION_GROUP_ICONS[SessionGroupBy.Harness],
    label: "Claude",
  },
};

export const Owner: Story = {
  args: {
    icon: SESSION_GROUP_ICONS[SessionGroupBy.Owner],
    label: "Daveth Oakhurst",
  },
};

export const NoDimensionIcon: Story = {
  args: {
    icon: SESSION_GROUP_ICONS[SessionGroupBy.None],
    label: SESSION_GROUP_BY_LABELS[SessionGroupBy.None],
  },
};

export const Collapsed: Story = {
  args: {
    icon: SESSION_GROUP_ICONS[SessionGroupBy.Status],
    isOpen: false,
    label: COLLAPSED_BAND_LABEL,
    onToggle: fn(),
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const header = canvas.getByRole("button", { name: COLLAPSED_BAND_LABEL });
    await expect(header).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(header);
    await expect(args.onToggle).toHaveBeenCalledTimes(1);
  },
};

export const AllDimensions: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="flex flex-col gap-6">
      {BANDED_DIMENSIONS.map((dimension) => (
        <BandStack dimension={dimension} key={dimension} />
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", {
        name: SESSION_STATUS_LABELS[SESSION_STATUS.ERROR],
      })
    ).toBeInTheDocument();
    const activeButtons = canvas.getAllByRole("button", {
      name: SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE],
    });
    await expect(activeButtons).toHaveLength(1);
    await expect(
      canvas.queryByRole("button", { name: "Stale" })
    ).not.toBeInTheDocument();
  },
};

export const LongBandLabel: Story = {
  args: {
    icon: SESSION_GROUP_ICONS[SessionGroupBy.Owner],
    label: "Alexandra Constantinopoulos-Whitfield (Platform Infrastructure)",
  },
  decorators: [
    (Story) => (
      <div className="w-full max-w-xs">
        <Story />
      </div>
    ),
  ],
};

const noopToggle = fn();

function BandStack({
  dimension,
}: Readonly<{ dimension: (typeof BANDED_DIMENSIONS)[number] }>) {
  const bands = buildSessionGroups(BANDED_ROWS, dimension) ?? [];
  return (
    <section className="flex flex-col">
      <p className="pb-1.5 font-medium text-muted-foreground text-xs uppercase tracking-wide">
        {SESSION_GROUP_BY_LABELS[dimension]}
      </p>
      {bands.map((band) => (
        <GroupSectionHeader
          icon={SESSION_GROUP_ICONS[dimension]}
          isOpen
          key={band.key}
          label={band.label}
          onToggle={noopToggle}
        />
      ))}
    </section>
  );
}
