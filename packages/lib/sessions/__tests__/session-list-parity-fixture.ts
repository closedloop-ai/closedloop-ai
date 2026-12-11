import {
  SESSION_LIST_PARITY_CONFORM_SCENARIO,
  SESSION_LIST_PARITY_NARROWING_SCENARIO,
} from "./session-list-parity-conform";
import { SESSION_LIST_PARITY_DIVERGENCE_SCENARIOS } from "./session-list-parity-divergences";
import { SESSION_LIST_PARITY_EVIDENCE_SCENARIO } from "./session-list-parity-evidence";
import type { SessionListParityScenario } from "./session-list-parity-model";
import {
  SESSION_LIST_PARITY_MULTI_RULE_SCENARIO,
  SESSION_LIST_PARITY_MULTI_RULE_TIE_SCENARIO,
} from "./session-list-parity-multi-rule";
import { SESSION_LIST_PARITY_SEMANTIC_SCENARIO } from "./session-list-parity-semantic";

export const SESSION_LIST_PARITY_SCENARIOS: readonly SessionListParityScenario[] =
  [
    SESSION_LIST_PARITY_CONFORM_SCENARIO,
    SESSION_LIST_PARITY_MULTI_RULE_SCENARIO,
    SESSION_LIST_PARITY_MULTI_RULE_TIE_SCENARIO,
    SESSION_LIST_PARITY_NARROWING_SCENARIO,
    SESSION_LIST_PARITY_EVIDENCE_SCENARIO,
    SESSION_LIST_PARITY_SEMANTIC_SCENARIO,
    ...SESSION_LIST_PARITY_DIVERGENCE_SCENARIOS,
  ];
