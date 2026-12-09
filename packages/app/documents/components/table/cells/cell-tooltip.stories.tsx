import { CELL_CLASSES } from "@repo/app/documents/components/table/cells/shared-cell-styles";
import { LabelledStates } from "@repo/app/shared/storybook/story-states";
import type { Meta, StoryObj } from "@storybook/react";
import { CellTooltip, TruncatedTitle } from "./cell-tooltip";

const meta = {
  title: "Composites v1.0/Documents/Cell Tooltip",
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "centered" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const LONG_TITLE =
  "Artifact cells: extend the eleven partially-covered types with their behaviour contract";

export const States: Story = {
  render: () => (
    <LabelledStates
      rows={[
        [
          "With text",
          <CellTooltip key="with" text={LONG_TITLE}>
            <div className={CELL_CLASSES}>
              <span className={CELL_TEXT_CLASSES}>{LONG_TITLE}</span>
            </div>
          </CellTooltip>,
        ],
        [
          "No text",
          <CellTooltip key="without" text={null}>
            <div className={CELL_CLASSES}>
              <span className={CELL_TEXT_CLASSES}>—</span>
            </div>
          </CellTooltip>,
        ],
        [
          "Truncated title",
          <div className={CELL_CLASSES} key="title">
            <TruncatedTitle text={LONG_TITLE} />
          </div>,
        ],
      ]}
    />
  ),
};

const CELL_TEXT_CLASSES = "truncate font-medium text-muted-foreground text-xs";
