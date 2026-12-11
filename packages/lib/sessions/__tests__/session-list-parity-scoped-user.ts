import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListQueryExpression,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  anyOf,
  desc,
  SessionListParityOwner,
} from "./session-list-parity-model";

const A = SessionListParityOwner.A;
const B = SessionListParityOwner.B;

export type SessionListParityScopedUserRequest = {
  name: string;
  userId?: SessionListParityOwner;
  expression?: ListQueryExpression;
  expectedKeys: readonly string[];
};

export const SESSION_LIST_PARITY_SCOPED_USER_LEGACY_SORT = {
  sortBy: SessionListField.LastActivity,
  sortDir: ListSortDirection.Desc,
} as const;

const ACTIVE_STATUS = lastActivityExpression([
  anyOf(SessionListField.Status, [SESSION_STATUS.ACTIVE]),
]);

export const SESSION_LIST_PARITY_SCOPED_USER_REQUESTS: readonly SessionListParityScopedUserRequest[] =
  [
    {
      name: "userId alone",
      userId: B,
      expectedKeys: ["p03", "p06", "p04", "p08"],
    },
    {
      name: "listQuery alone",
      expression: ACTIVE_STATUS,
      expectedKeys: ["p07", "p01", "p03"],
    },
    {
      name: "userId and listQuery together",
      userId: B,
      expression: ACTIVE_STATUS,
      expectedKeys: ["p03"],
    },
    {
      name: "a User clause naming both owners beside userId",
      userId: A,
      expression: lastActivityExpression([
        anyOf(SessionListField.User, [A, B]),
      ]),
      expectedKeys: ["p07", "p01", "p02", "p05"],
    },
    {
      name: "a User clause excluding the userId owner",
      userId: A,
      expression: lastActivityExpression([anyOf(SessionListField.User, [B])]),
      expectedKeys: [],
    },
  ];

function lastActivityExpression(
  filters: NonNullable<ListQueryExpression["filters"]>
): ListQueryExpression {
  return {
    version: LIST_QUERY_EXPRESSION_VERSION,
    filters,
    sorts: [desc(SessionListField.LastActivity)],
  };
}
