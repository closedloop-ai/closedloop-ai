import { ARTIFACT_STATUS_DETAIL } from "@repo/api/src/types/artifact-status";
import { ARTIFACT_STATUS_DETAIL_LABELS } from "@repo/api/src/types/artifact-status-display";
import { formatTimeOfDayOrMonthDay } from "@repo/app/shared/lib/date-utils";
import { TableCellValueState } from "@repo/design-system/components/ui/table-cell-primitives";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within } from "storybook/test";
import {
  RELATED_SESSIONS_TABLE_EMPTY_TITLE,
  RelatedSessionsTableCell,
  type RelatedSessionTableItem,
} from "./related-sessions-table-cell";
import {
  RELATED_SESSIONS_FIXTURE_ITEMS,
  RELATED_SESSIONS_FIXTURE_NOW,
} from "./related-sessions-table-cell.fixtures";

const ACTIVE_SESSION_NAME = new RegExp(
  `SES-595-3 · Avery Example · ${ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionRunning]} · Wrote to artifact`
);
const OVERFLOW_COUNT = /\+\d/;
const FAILED_SESSION_NAME = /SES-595-1/;
const PICTURE_OWNER = /SES-595-3 · Avery Example/;
const NO_PICTURE_OWNER = /SES-595-3 · Morgan Sample/;

const meta = {
  title: "Composites v1.0/App Shell/Related Sessions Table Cell",
  component: RelatedSessionsTableCell,
  tags: ["deprecated", "autodocs"],
  args: {
    items: RELATED_SESSIONS_FIXTURE_ITEMS,
    now: RELATED_SESSIONS_FIXTURE_NOW,
  },
  argTypes: {
    disabled: { control: "boolean" },
    focusVisible: { control: "boolean" },
    selected: { control: "boolean" },
    state: {
      control: "select",
      options: [
        TableCellValueState.Default,
        TableCellValueState.Error,
        TableCellValueState.Forbidden,
        TableCellValueState.Loading,
        TableCellValueState.Partial,
        TableCellValueState.Unavailable,
      ],
    },
  },
  parameters: { layout: "centered" },
} satisfies Meta<typeof RelatedSessionsTableCell>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Presentation: Story = {
  render: (args) => (
    <div className="w-[320px]">
      <RelatedSessionsTableCell {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const active = canvas.getAllByTitle(ACTIVE_SESSION_NAME)[0];
    const failed = canvas.getAllByTitle(FAILED_SESSION_NAME)[0];

    await expect(active).toHaveTextContent(
      fixtureLabel(RELATED_SESSIONS_FIXTURE_ITEMS[0])
    );
    await expect(failed).toHaveTextContent(
      fixtureLabel(RELATED_SESSIONS_FIXTURE_ITEMS[2])
    );
    await expect(failed).toHaveClass("bg-destructive");
  },
};

export const MeasuredOverflow: Story = {
  render: (args) => (
    <div className="w-[112px]">
      <RelatedSessionsTableCell {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const overflow = await canvas.findByText(OVERFLOW_COUNT);

    await expect(overflow).toBeVisible();
    await userEvent.hover(overflow);
    const tooltip = await within(canvasElement.ownerDocument.body).findByRole(
      "tooltip"
    );

    await expect(tooltip).toHaveTextContent("SES-595-3");
    await expect(tooltip).toHaveTextContent("SES-595-1");
  },
};

export const Empty: Story = {
  args: { items: [] },
  play: async ({ canvasElement }) => {
    const empty = canvasElement.querySelector('[data-slot="grid-empty-value"]');

    await expect(empty).toBeVisible();
    await expect(empty).toHaveAttribute(
      "title",
      RELATED_SESSIONS_TABLE_EMPTY_TITLE
    );
  },
};

export const AvatarSources: Story = {
  render: () => (
    <div className="grid w-[320px] grid-cols-[90px_220px] items-center gap-x-4 gap-y-4">
      <span className="text-muted-foreground text-sm">Picture</span>
      <RelatedSessionsTableCell
        items={[RELATED_SESSIONS_FIXTURE_ITEMS[0]]}
        now={RELATED_SESSIONS_FIXTURE_NOW}
      />
      <span className="text-muted-foreground text-sm">No picture</span>
      <RelatedSessionsTableCell
        items={[
          {
            ...RELATED_SESSIONS_FIXTURE_ITEMS[0],
            id: "session-no-picture",
            ownerAvatarUrl: undefined,
            ownerName: "Morgan Sample",
          },
        ]}
        now={RELATED_SESSIONS_FIXTURE_NOW}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const withPicture = canvas.getAllByTitle(PICTURE_OWNER)[0];
    const withoutPicture = canvas.getAllByTitle(NO_PICTURE_OWNER)[0];

    await expect(withPicture).toHaveClass("rounded-full");
    await expect(withoutPicture).toHaveClass("rounded-full");
    await expect(within(withPicture).getByText("A")).toBeInTheDocument();
    await expect(within(withoutPicture).getByText("M")).toBeInTheDocument();
  },
};

export const Disabled: Story = {
  args: { items: [RELATED_SESSIONS_FIXTURE_ITEMS[0]], disabled: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const cell = canvasElement.querySelector("[data-cell-disabled]");
    const chip = canvas.getAllByTitle(ACTIVE_SESSION_NAME)[0];

    await expect(cell).toHaveAttribute("aria-disabled", "true");
    await expect(cell).toHaveClass("pointer-events-none");
    await expect(cell).toHaveClass("opacity-50");
    await expect(chip).toHaveAttribute("aria-disabled", "true");
    await expect(
      canvas.queryByRole("button", { name: ACTIVE_SESSION_NAME })
    ).toBeNull();
    await expect(
      canvas.queryByRole("link", { name: ACTIVE_SESSION_NAME })
    ).toBeNull();
  },
};

export const FocusVisible: Story = {
  args: { items: [RELATED_SESSIONS_FIXTURE_ITEMS[0]], focusVisible: true },
  play: async ({ canvasElement }) => {
    const cell = canvasElement.querySelector("[data-cell-focus-visible]");

    await expect(cell).toHaveClass("ring-2");
    await expect(cell).toHaveClass("ring-ring");
  },
};

export const Selected: Story = {
  args: { items: [RELATED_SESSIONS_FIXTURE_ITEMS[0]], selected: true },
  play: async ({ canvasElement }) => {
    const cell = canvasElement.querySelector("[data-cell-selected]");

    await expect(cell).toHaveClass("bg-primary/10");
  },
};

export const Loading: Story = {
  args: {
    items: [RELATED_SESSIONS_FIXTURE_ITEMS[0]],
    state: TableCellValueState.Loading,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const status = canvasElement.querySelector('[role="status"]');

    await expect(status).toHaveAttribute("aria-busy", "true");
    await expect(status).toHaveTextContent("Loading cell value");
    await expect(canvas.queryByTitle(ACTIVE_SESSION_NAME)).toBeNull();
  },
};

function fixtureLabel(item: RelatedSessionTableItem): string {
  return formatTimeOfDayOrMonthDay(item.occurredAt, {
    now: RELATED_SESSIONS_FIXTURE_NOW,
  });
}
