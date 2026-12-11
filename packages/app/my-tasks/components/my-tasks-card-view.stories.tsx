import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import type { Meta, StoryObj } from "@storybook/react";
import { CheckSquareIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { DocumentRowData } from "../../documents/lib/artifact-row-adapter";
import { makeArtifact } from "../../shared/test-fixtures/documents";
import { MyTasksCardView } from "./my-tasks-card-view";

function StubBoard({ label }: Readonly<{ label: string }>) {
  return (
    <div className="flex flex-1 items-center justify-center rounded-md border border-dashed p-8 text-muted-foreground text-sm">
      {label}
    </div>
  );
}

const POPULATED_BOARD: ReactNode = <StubBoard label="Kanban board" />;
const QUEUE_CLEAR_STATE: ReactNode = (
  <EmptyState
    description="Ready to start something new?"
    icon={CheckSquareIcon}
    title="Your queue is clear"
  />
);

function cardsOf(count: number): DocumentRowData[] {
  return Array.from({ length: count }, (_unused, i) =>
    makeArtifact({ id: `doc-${i}`, assigneeId: "user-1" })
  );
}

const meta = {
  title: "Composites v1.0/My Tasks/My Tasks Card View",
  component: MyTasksCardView,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "fullscreen" },
  args: {
    artifacts: cardsOf(50),
    assigneeId: "user-1",
    board: POPULATED_BOARD,
    emptyState: QUEUE_CLEAR_STATE,
    isError: false,
    isLoading: false,
    isNarrowed: false,
    isUserLoading: false,
    offset: 0,
    onClearFilters: () => undefined,
    onPageChange: () => undefined,
    onRetry: () => undefined,
    page: 0,
    pageCount: 50,
    total: 137,
    totalPages: 3,
  },
  decorators: [
    (Story) => (
      <div className="flex h-[32rem] flex-col border">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof MyTasksCardView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Populated: Story = {};

export const LoadFailed: Story = {
  args: { artifacts: [], isError: true, pageCount: 0, total: 0 },
};

export const Loading: Story = {
  args: {
    artifacts: [],
    board: <StubBoard label="Loading…" />,
    isLoading: true,
    pageCount: 0,
  },
};

export const SignedOut: Story = {
  args: {
    artifacts: [],
    assigneeId: null,
    board: <StubBoard label="Sign in to see your assigned artifacts." />,
    pageCount: 0,
  },
};

export const EmptyQueue: Story = {
  args: { artifacts: [], pageCount: 0, total: 0, totalPages: 1 },
};

export const FilteredToNothing: Story = {
  args: { artifacts: [], isNarrowed: true, pageCount: 50 },
};

export const AllUndrawablePage: Story = {
  args: { artifacts: [], pageCount: 50 },
};

export const PartiallyDrawnPage: Story = {
  args: { artifacts: cardsOf(49), pageCount: 50 },
};
