import { Priority } from "@repo/api/src/types/common";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Harness } from "../../harness/types";
import {
  anyOf,
  row,
  SessionListParityOwner,
  type SessionListParityRow,
} from "./session-list-parity-model";

export type SessionListParityGroupHeader = {
  key: string | null;
  count: number;
  subgroups?: readonly SessionListParityGroupHeader[];
};

export type SessionListParityGroupCase = {
  name: string;
  expression: ListQueryExpression;
  groupBy: SessionListField;
  secondaryGroupBy?: SessionListField;
  expectedGroups: readonly SessionListParityGroupHeader[];
  expectedTotal: number;
};

const A = SessionListParityOwner.A;
const B = SessionListParityOwner.B;
const ENDED_AT = "2026-06-12T08:00:00.000Z";

export const SESSION_LIST_PARITY_GROUP_ROWS: readonly SessionListParityRow[] = [
  row({
    key: "g1",
    owner: A,
    status: SESSION_STATUS.ACTIVE,
    harness: Harness.Claude,
    model: "opus",
    priority: Priority.Urgent,
  }),
  row({
    key: "g2",
    owner: B,
    status: SESSION_STATUS.ACTIVE,
    harness: "Claude",
    model: " opus ",
    priority: Priority.Low,
  }),
  row({
    key: "g3",
    owner: A,
    status: SESSION_STATUS.INACTIVE,
    harness: Harness.Codex,
    model: "",
    priority: Priority.High,
    endedAt: ENDED_AT,
  }),
  row({
    key: "g4",
    owner: B,
    status: SESSION_STATUS.ERROR,
    harness: " codex ",
    model: null,
    priority: null,
    endedAt: ENDED_AT,
  }),
  row({
    key: "g5",
    owner: A,
    status: SESSION_STATUS.INACTIVE,
    harness: Harness.Claude,
    model: "sonnet",
    priority: Priority.Medium,
    endedAt: ENDED_AT,
  }),
  row({
    key: "g6",
    owner: B,
    status: SESSION_STATUS.ERROR,
    harness: Harness.Codex,
    model: "opus",
    priority: Priority.Urgent,
    endedAt: ENDED_AT,
  }),
];

const ALL_ROWS: ListQueryExpression = {
  version: LIST_QUERY_EXPRESSION_VERSION,
};

export const SESSION_LIST_PARITY_GROUP_CASES: readonly SessionListParityGroupCase[] =
  [
    {
      name: "status, code-unit order",
      expression: ALL_ROWS,
      groupBy: SessionListField.Status,
      expectedGroups: [
        { key: SESSION_STATUS.ACTIVE, count: 2 },
        { key: SESSION_STATUS.ERROR, count: 2 },
        { key: SESSION_STATUS.INACTIVE, count: 2 },
      ],
      expectedTotal: 6,
    },
    {
      name: "harness, case and padding folded",
      expression: ALL_ROWS,
      groupBy: SessionListField.Harness,
      expectedGroups: [
        { key: Harness.Claude, count: 3 },
        { key: Harness.Codex, count: 3 },
      ],
      expectedTotal: 6,
    },
    {
      name: "model, padding folded and blank with absent",
      expression: ALL_ROWS,
      groupBy: SessionListField.Model,
      expectedGroups: [
        { key: "opus", count: 3 },
        { key: "sonnet", count: 1 },
        { key: null, count: 2 },
      ],
      expectedTotal: 6,
    },
    {
      name: "priority, urgent first and none last",
      expression: ALL_ROWS,
      groupBy: SessionListField.Priority,
      expectedGroups: [
        { key: Priority.Urgent, count: 2 },
        { key: Priority.High, count: 1 },
        { key: Priority.Medium, count: 1 },
        { key: Priority.Low, count: 1 },
        { key: null, count: 1 },
      ],
      expectedTotal: 6,
    },
    {
      name: "user, by display name",
      expression: ALL_ROWS,
      groupBy: SessionListField.User,
      expectedGroups: [
        { key: B, count: 3 },
        { key: A, count: 3 },
      ],
      expectedTotal: 6,
    },
    {
      name: "harness then model, nested",
      expression: ALL_ROWS,
      groupBy: SessionListField.Harness,
      secondaryGroupBy: SessionListField.Model,
      expectedGroups: [
        {
          key: Harness.Claude,
          count: 3,
          subgroups: [
            { key: "opus", count: 2 },
            { key: "sonnet", count: 1 },
          ],
        },
        {
          key: Harness.Codex,
          count: 3,
          subgroups: [
            { key: "opus", count: 1 },
            { key: null, count: 2 },
          ],
        },
      ],
      expectedTotal: 6,
    },
    {
      name: "priority, under a status filter",
      expression: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [
          anyOf(SessionListField.Status, [
            SESSION_STATUS.ACTIVE,
            SESSION_STATUS.INACTIVE,
          ]),
        ],
      },
      groupBy: SessionListField.Priority,
      expectedGroups: [
        { key: Priority.Urgent, count: 1 },
        { key: Priority.High, count: 1 },
        { key: Priority.Medium, count: 1 },
        { key: Priority.Low, count: 1 },
      ],
      expectedTotal: 4,
    },
  ];

export function bindParityGroupOwners(
  groups: readonly SessionListParityGroupHeader[],
  ownerIds: Readonly<Record<SessionListParityOwner, string>>
): SessionListParityGroupHeader[] {
  return groups.map((header) => ({
    ...header,
    key: isParityOwner(header.key) ? ownerIds[header.key] : header.key,
    ...(header.subgroups === undefined
      ? {}
      : { subgroups: bindParityGroupOwners(header.subgroups, ownerIds) }),
  }));
}

function isParityOwner(value: string | null): value is SessionListParityOwner {
  return Object.values(SessionListParityOwner).some((owner) => owner === value);
}
