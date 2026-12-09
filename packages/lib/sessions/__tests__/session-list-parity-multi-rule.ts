import { SessionListField } from "@repo/api/src/types/list-query-fields";
import {
  SESSION_LIST_PARITY_CONFORM_SCENARIO,
  SESSION_LIST_PARITY_NARROWING_SCENARIO,
} from "./session-list-parity-conform";
import {
  asc,
  conform,
  desc,
  type SessionListParityScenario,
} from "./session-list-parity-model";

export const SESSION_LIST_PARITY_MULTI_RULE_SCENARIO: SessionListParityScenario =
  {
    name: "multi-rule sorts",
    rows: SESSION_LIST_PARITY_CONFORM_SCENARIO.rows,
    cases: [
      conform(
        "two sort rules",
        [],
        [asc(SessionListField.Status), desc(SessionListField.Cost)],
        ["p08", "p04", "p05", "p06", "p02", "p03", "p07", "p01"]
      ),
    ],
  };

export const SESSION_LIST_PARITY_MULTI_RULE_TIE_SCENARIO: SessionListParityScenario =
  {
    name: "multi-rule last activity narrowing",
    rows: SESSION_LIST_PARITY_NARROWING_SCENARIO.rows,
    cases: [
      conform(
        "cost, then last activity desc",
        [],
        [asc(SessionListField.Cost), desc(SessionListField.LastActivity)],
        ["w-a", "w-c", "w-b"]
      ),
    ],
  };
