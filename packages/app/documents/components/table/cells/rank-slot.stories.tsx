import { RankInteractionMode } from "@repo/app/documents/components/table/sort-keys";
import { LabelledStates } from "@repo/app/shared/storybook/story-states";
import type { Meta, StoryObj } from "@storybook/react";
import { GripVerticalIcon } from "lucide-react";
import { buildRankSlot, RANK_DRAG_HANDLE_CLASS } from "./rank-slot";

const meta = {
  title: "Composites v1.0/Documents/Rank Slot",
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "centered" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const DRAG_HANDLE = (
  <button
    aria-label="Reorder row"
    className={RANK_DRAG_HANDLE_CLASS}
    type="button"
  >
    <GripVerticalIcon className="h-4 w-4" />
  </button>
);

export const States: Story = {
  render: () => (
    <LabelledStates
      rows={[
        ["Draggable", slotRow(RankInteractionMode.Enabled, false)],
        [
          "Disabled by grouping",
          slotRow(RankInteractionMode.DisabledGrouped, false),
        ],
        ["Reserved spacer", slotRow(undefined, true)],
        ["Not a rank surface", slotRow(undefined, false)],
      ]}
    />
  ),
};

function slotRow(
  mode: RankInteractionMode | undefined,
  reserveRankSlot: boolean
) {
  return (
    <div className="group/row flex min-h-11 items-center pr-3 pl-2">
      {buildRankSlot(mode, DRAG_HANDLE, reserveRankSlot)}
      <span className="ml-1.5 truncate font-medium text-base text-foreground">
        Artifact cell primitives
      </span>
    </div>
  );
}
