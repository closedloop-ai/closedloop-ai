import {
  sessionControls,
  sessionsPagination,
} from "@repo/app/agents/lib/session-mock-data";
import type { SessionControls } from "@repo/app/agents/lib/session-types";
import type { PaginationState } from "@repo/design-system/components/ui/types";
import { remountKey } from "@repo/design-system/storybook/remount-key";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { SessionsControls } from "./sessions-controls";

const meta = {
  title: "Composites v1.0/Sessions/Sessions Controls",
  component: SessionsControls,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: {
    controls: sessionControls,
    pagination: sessionsPagination,
  },
  argTypes: {
    controls: { control: false },
    pagination: { control: false },
    onSearchValueChange: { control: false },
    onDirectoryValueChange: { control: false },
    onSortValueChange: { control: false },
    onSortDirectionChange: { control: false },
    onRefresh: { control: false },
    onHarnessValueChange: { control: false },
    onStatusValueChange: { control: false },
    onPageChange: { control: false },
  },
} satisfies Meta<typeof SessionsControls>;

export default meta;
type Story = StoryObj<typeof meta>;

function InteractiveSessionsControls({
  controls: initialControls,
  pagination: initialPagination,
}: {
  controls: SessionControls;
  pagination: PaginationState;
}) {
  const [controls, setControls] = useState<SessionControls>(initialControls);
  const [pagination, setPagination] =
    useState<PaginationState>(initialPagination);

  return (
    <SessionsControls
      controls={controls}
      onDirectoryValueChange={(value) =>
        setControls((current) => ({ ...current, directoryValue: value }))
      }
      onHarnessValueChange={(value) =>
        setControls((current) => ({ ...current, harnessValue: value }))
      }
      onPageChange={(page) =>
        setPagination((current) => ({ ...current, page }))
      }
      onRefresh={() => undefined}
      onSearchValueChange={(value) =>
        setControls((current) => ({ ...current, searchValue: value }))
      }
      onSortDirectionChange={(sortDescending) =>
        setControls((current) => ({ ...current, sortDescending }))
      }
      onSortValueChange={(sortValue) =>
        setControls((current) => ({ ...current, sortValue }))
      }
      onStatusValueChange={(value) =>
        setControls((current) => ({ ...current, statusValue: value }))
      }
      pagination={pagination}
    />
  );
}

export const Default: Story = {
  render: (args) => (
    <InteractiveSessionsControls
      controls={args.controls}
      key={remountKey(args.controls, args.pagination)}
      pagination={args.pagination}
    />
  ),
};

export const EmptyResults: Story = {
  args: {
    controls: {
      ...sessionControls,
      searchValue: "no-match",
      statusValue: "error",
    },
    onRefresh: () => undefined,
    pagination: { ...sessionsPagination, page: 0, total: 0, totalPages: 1 },
  },
};

export const PartialWiring: Story = {
  args: {
    controls: {
      ...sessionControls,
      harnessValue: "claude",
      refreshLabel: "Refresh sync status",
      statusValue: "waiting",
    },
    onHarnessValueChange: () => undefined,
    onPageChange: () => undefined,
    onRefresh: () => undefined,
    pagination: { ...sessionsPagination, page: 1 },
  },
};

export const ReadOnlySnapshot: Story = {
  args: {
    controls: {
      ...sessionControls,
      directoryValue: "/workspace/closedloop-ai",
      harnessValue: "codex",
      searchValue: "review",
      sortDescending: false,
      sortValue: "duration",
      statusValue: "completed",
    },
    pagination: { ...sessionsPagination, page: 2, totalPages: 6 },
  },
};
