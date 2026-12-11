import { IssueStatus } from "./types/document.ts";

const BoardRepresentedParityAssignee = {
  Alice: "alice",
} as const;
type BoardRepresentedParityAssignee =
  (typeof BoardRepresentedParityAssignee)[keyof typeof BoardRepresentedParityAssignee];

export type BoardRepresentedParityRow = {
  assignee: BoardRepresentedParityAssignee | null;
  key: string;
  parentKey: string | null;
  status: IssueStatus;
};

export const BOARD_REPRESENTED_PARITY_ROWS: readonly BoardRepresentedParityRow[] =
  [
    { assignee: null, key: "A", parentKey: null, status: IssueStatus.Todo },
    {
      assignee: BoardRepresentedParityAssignee.Alice,
      key: "B",
      parentKey: null,
      status: IssueStatus.Todo,
    },
    { assignee: null, key: "C", parentKey: null, status: IssueStatus.Done },
    {
      assignee: BoardRepresentedParityAssignee.Alice,
      key: "D",
      parentKey: null,
      status: IssueStatus.Todo,
    },
    {
      assignee: BoardRepresentedParityAssignee.Alice,
      key: "A1",
      parentKey: "A",
      status: IssueStatus.Todo,
    },
    {
      assignee: BoardRepresentedParityAssignee.Alice,
      key: "A2",
      parentKey: "A",
      status: IssueStatus.Done,
    },
    { assignee: null, key: "A1a", parentKey: "A1", status: IssueStatus.Todo },
    { assignee: null, key: "B1", parentKey: "B", status: IssueStatus.Todo },
    { assignee: null, key: "D1", parentKey: "D", status: IssueStatus.Done },
    {
      assignee: BoardRepresentedParityAssignee.Alice,
      key: "D1a",
      parentKey: "D1",
      status: IssueStatus.Todo,
    },
  ];

export type BoardRepresentedParityScenario = {
  expectedLanes: Readonly<Partial<Record<IssueStatus, number>>>;
  filters: {
    assignee?: BoardRepresentedParityAssignee;
    hideCompleted?: boolean;
  };
  name: string;
};

export const BOARD_REPRESENTED_PARITY_SCENARIOS: readonly BoardRepresentedParityScenario[] =
  [
    {
      expectedLanes: { [IssueStatus.Todo]: 9, [IssueStatus.Done]: 1 },
      filters: {},
      name: "no filter",
    },
    {
      expectedLanes: { [IssueStatus.Todo]: 7 },
      filters: { assignee: BoardRepresentedParityAssignee.Alice },
      name: "a non-matching root above a matching child",
    },
    {
      expectedLanes: { [IssueStatus.Todo]: 8 },
      filters: { hideCompleted: true },
      name: "hide completed",
    },
  ];
