import { GridTableV2SectionHeaderRow } from "@repo/design-system/components/ui/grid-table-v2-section-header-row";
import type { Meta, StoryObj } from "@storybook/react";
import { FolderIcon } from "lucide-react";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Grid Table V2 Section Header Row",
  tags: ["deprecated"],
  component: GridTableV2SectionHeaderRow,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof GridTableV2SectionHeaderRow>;

export default meta;

type Story = StoryObj<typeof meta>;

const COLUMN_COUNT = 4;

const GROUP_HEADER_CLASS = "bg-background py-3 font-semibold";
const SUBGROUP_HEADER_CLASS = "bg-background py-3 pl-10 font-semibold";

const GROUP_LABEL_PATTERN = /Active/;
const SUBGROUP_LABEL_PATTERN = /Archived/;

const HEADER_ICON_CLASS = "size-4 shrink-0 text-muted-foreground";

export const Default: Story = {
  args: {
    className: GROUP_HEADER_CLASS,
    columnCount: COLUMN_COUNT,
    count: 12,
    icon: <FolderIcon className={HEADER_ICON_CLASS} />,
    isOpen: true,
    label: "Active",
    onToggle: () => undefined,
  },
  render: () => <SectionHeaderRowStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const grid = canvas.getByRole("grid", { name: "Artifacts" });
    await expect(within(grid).getAllByRole("rowgroup")).toHaveLength(2);
    await expect(within(grid).getAllByRole("row")).toHaveLength(2);

    const group = canvas.getByRole("button", { name: GROUP_LABEL_PATTERN });
    await expect(group).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(group);
    await expect(group).toHaveAttribute("aria-expanded", "false");

    await expect(
      canvas.getByRole("button", { name: SUBGROUP_LABEL_PATTERN })
    ).toHaveAttribute("aria-expanded", "false");
  },
};

function SectionHeaderRowStory() {
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    active: true,
    archived: false,
  });
  const toggle = (key: string) =>
    setOpenGroups((previous) => ({ ...previous, [key]: !previous[key] }));

  return (
    <main className="min-h-screen bg-background p-8">
      {/* biome-ignore lint/a11y/useSemanticElements: a CSS-grid table cannot be a real <table>; role="grid" is the correct ARIA mapping and is what GridTableV2 itself uses. */}
      <div
        aria-colcount={COLUMN_COUNT}
        aria-label="Artifacts"
        className="overflow-hidden rounded-md border"
        role="grid"
      >
        {/* biome-ignore lint/a11y/useSemanticElements: a grid may own only rows and rowgroups, so each section is a role="rowgroup" — the shape GridTableV2 renders. */}
        <div role="rowgroup">
          <GridTableV2SectionHeaderRow
            className={GROUP_HEADER_CLASS}
            columnCount={COLUMN_COUNT}
            count={12}
            icon={<FolderIcon className={HEADER_ICON_CLASS} />}
            isOpen={openGroups.active === true}
            label="Active"
            onToggle={() => toggle("active")}
          />
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: same rowgroup ownership rule, for the nested section. */}
        <div role="rowgroup">
          <GridTableV2SectionHeaderRow
            className={SUBGROUP_HEADER_CLASS}
            columnCount={COLUMN_COUNT}
            icon={<FolderIcon className={HEADER_ICON_CLASS} />}
            isOpen={openGroups.archived === true}
            label="Archived"
            onToggle={() => toggle("archived")}
          />
        </div>
      </div>
    </main>
  );
}
