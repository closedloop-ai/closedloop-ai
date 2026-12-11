import {
  ARTIFACT_STATUS_DETAIL,
  DISPLAYED_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_DISPLAY_LABELS,
} from "@repo/api/src/types/artifact-status-display";
import { GridTable } from "@repo/design-system/components/ui/grid-table";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within } from "storybook/test";
import {
  RELATED_SESSIONS_EMPTY_TITLE,
  RelatedSessionsCell,
  type RelatedSessionsCellItem,
} from "./related-sessions-cell";

const NOW = new Date("2026-08-21T15:00:00.000Z");
const TIME_OF_DAY = /\d{1,2}:\d{2}\s?(AM|PM)/;
const ADA_CONTRIBUTION = /by Ada Lovelace, Aug 21, 2026/;
const UNKNOWN_OWNER_CONTRIBUTION = /by Unknown owner, Aug 2, 2026/;
const OVERFLOW_SENTENCE = /related sessions not shown/;
const ANY_OVERFLOW = /more/;
const MIDDLE_TRIGGER_NAME = /Review the eligibility query/;
const MIDDLE_DETAIL = "by Grace Hopper, Aug 14, 2026 at 6:30 PM";

const ITEMS: RelatedSessionsCellItem[] = [
  {
    id: "session-newest",
    label: "Refactor the ingest fold",
    ownerName: "Ada Lovelace",
    ownerAvatarUrl:
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16'%3E%3Crect width='16' height='16' fill='%236366f1'/%3E%3C/svg%3E",
    status: "active",
    occurredAt: "2026-08-21T09:04:00.000Z",
    relationshipLabel: "Contributed",
    occurredAtLabel: "Aug 21, 2026 at 9:04 AM",
  },
  {
    id: "session-middle",
    label: "Review the eligibility query",
    ownerName: "Grace Hopper",
    ownerAvatarUrl: null,
    status: "inactive",
    occurredAt: "2026-08-14T18:30:00.000Z",
    relationshipLabel: "Commented",
    occurredAtLabel: "Aug 14, 2026 at 6:30 PM",
  },
  {
    id: "session-oldest",
    label: "Draft the provenance model",
    ownerName: null,
    ownerAvatarUrl: null,
    status: "error",
    occurredAt: "2026-08-02T11:00:00.000Z",
    relationshipLabel: "Contributed",
    occurredAtLabel: "Aug 2, 2026 at 11:00 AM",
  },
];

const meta = {
  title: "Composites v1.0/Documents/Related Sessions Cell",
  component: RelatedSessionsCell,
  tags: ["deprecated", "autodocs"],
  args: { items: ITEMS, now: NOW },
} satisfies Meta<typeof RelatedSessionsCell>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Presentation: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText("Refactor the ingest fold")).toBeVisible();
    await expect(
      canvas.getByText("Review the eligibility query")
    ).toBeVisible();
    await expect(canvas.getByText("Draft the provenance model")).toBeVisible();
    await expect(canvas.getByText(ADA_CONTRIBUTION)).toBeInTheDocument();
    await expect(
      canvas.getByText(UNKNOWN_OWNER_CONTRIBUTION)
    ).toBeInTheDocument();
    await expect(canvas.getAllByText("Contributed")).toHaveLength(2);
    await expect(canvas.getByText("Commented")).toBeVisible();
  },
};

export const NewestContributionFirst: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const rendered = canvas
      .getAllByRole("listitem")
      .map((node) => node.textContent ?? "");

    await expect(rendered).toHaveLength(3);
    await expect(rendered[0]).toContain("Refactor the ingest fold");
    await expect(rendered[1]).toContain("Review the eligibility query");
    await expect(rendered[2]).toContain("Draft the provenance model");
  },
};

export const StatusIsWordedNotOnlyColored: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    for (const [root, detail] of [
      [
        DISPLAYED_ARTIFACT_STATUS.InProgress,
        ARTIFACT_STATUS_DETAIL.SessionRunning,
      ],
      [DISPLAYED_ARTIFACT_STATUS.Done, ARTIFACT_STATUS_DETAIL.SessionCompleted],
      [
        DISPLAYED_ARTIFACT_STATUS.Canceled,
        ARTIFACT_STATUS_DETAIL.SessionFailed,
      ],
    ] as const) {
      const rootLabel = ARTIFACT_STATUS_DISPLAY_LABELS[root];
      const detailLabel = ARTIFACT_STATUS_DETAIL_LABELS[detail];
      const badge = canvas.getByLabelText(`${rootLabel}, ${detailLabel}`);
      await expect(badge).toBeVisible();
      await expect(badge).toHaveTextContent(`${rootLabel} · ${detailLabel}`);
    }
  },
};

export const TodayReadsAsATime: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [newest, middle, oldest] = canvas.getAllByRole("listitem");

    await expect(newest.textContent).toMatch(TIME_OF_DAY);
    await expect(middle.textContent).toContain("08/14");
    await expect(oldest.textContent).toContain("08/02");
  },
};

export const Overflow: Story = {
  args: { total: 11 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText("+8 more")).toBeVisible();
    await expect(canvas.getByText(OVERFLOW_SENTENCE)).toBeInTheDocument();
  },
};

export const NoOverflowWhenComplete: Story = {
  args: { total: 3 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getAllByRole("listitem")).toHaveLength(3);
    await expect(canvas.queryByText(ANY_OVERFLOW)).not.toBeInTheDocument();
  },
};

export const ActivationDisclosure: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(
      canvas.getByRole("button", { name: MIDDLE_TRIGGER_NAME })
    );

    await expect(await findOpenDisclosureDetail(canvasElement)).toBeVisible();
  },
};

export const KeyboardDisclosure: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", {
      name: MIDDLE_TRIGGER_NAME,
    });

    trigger.focus();
    await expect(trigger).toHaveFocus();
    await userEvent.keyboard("{Enter}");

    await expect(await findOpenDisclosureDetail(canvasElement)).toBeVisible();
  },
};

export const ReadOnly: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getAllByRole("listitem")).toHaveLength(3);

    const controls = canvas.getAllByRole("button");
    await expect(controls).toHaveLength(3);
    for (const control of controls) {
      await expect(control).toHaveAttribute("aria-haspopup", "dialog");
    }

    await expect(canvas.queryAllByRole("textbox")).toHaveLength(0);
    await expect(
      canvasElement.querySelectorAll("input, textarea, [contenteditable]")
    ).toHaveLength(0);
    await expect(
      canvasElement.querySelectorAll("[data-grid-primary-editor]")
    ).toHaveLength(0);
  },
};

export const NotYetNavigable: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getAllByRole("listitem")).toHaveLength(3);
    await expect(canvas.queryAllByRole("link")).toHaveLength(0);
    await expect(
      canvasElement.querySelectorAll("a[href], [role='link']")
    ).toHaveLength(0);
  },
};

export const Empty: Story = {
  args: { items: [] },
  play: async ({ canvasElement }) => {
    const empty = canvasElement.querySelector('[data-slot="grid-empty-value"]');

    await expect(empty).toBeVisible();
    await expect(empty).toHaveAttribute("title", RELATED_SESSIONS_EMPTY_TITLE);
  },
};

type ArtifactRow = {
  id: string;
  name: string;
  sessions: RelatedSessionsCellItem[];
  total: number;
};

const ROWS: ArtifactRow[] = [
  { id: "PRD-595", name: "Provenance PRD", sessions: ITEMS, total: 11 },
  { id: "ISS-7235", name: "Related Sessions field", sessions: [], total: 0 },
];

export const ConsumedByGridTable: StoryObj = {
  render: () => (
    <GridTable<ArtifactRow>
      columns={[{ id: "sessions", label: "Related Sessions" }]}
      getRowId={(row) => row.id}
      gridTemplateColumns="minmax(12rem, 1fr) minmax(20rem, 2fr)"
      items={ROWS}
      leadingLabel="Artifact"
      renderCell={(columnId, row) =>
        columnId === "sessions" ? (
          <RelatedSessionsCell
            items={row.sessions}
            now={NOW}
            total={row.total}
          />
        ) : null
      }
      renderLead={(row) => row.name}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText("Refactor the ingest fold")).toBeVisible();
    await expect(canvas.getByText("+8 more")).toBeVisible();
    await expect(
      canvasElement.querySelector('[data-slot="grid-empty-value"]')
    ).toBeVisible();
    await expect(
      canvasElement.querySelectorAll("input, textarea, [contenteditable]")
    ).toHaveLength(0);
    await expect(
      canvasElement.querySelectorAll("[data-grid-primary-editor]")
    ).toHaveLength(0);
  },
};

async function findOpenDisclosureDetail(
  canvasElement: HTMLElement
): Promise<HTMLElement> {
  const panel = await within(canvasElement.ownerDocument.body).findByRole(
    "dialog"
  );

  return within(panel).getByText(MIDDLE_DETAIL);
}
