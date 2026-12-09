import {
  type SessionCostBucketId,
  SessionPrAssociationId,
} from "@repo/api/src/agent-session-filters";
import { ListQueryRefusal } from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Harness } from "../../harness/types";
import {
  anyOf,
  asc,
  between,
  conform,
  desc,
  divergence,
  refusal,
  row,
  SessionListKnownDivergence,
  SessionListParityOwner,
  SessionListParityPullRequest,
  type SessionListParityRow,
  type SessionListParityScenario,
} from "./session-list-parity-model";

const A = SessionListParityOwner.A;
const B = SessionListParityOwner.B;
const byLastActivity = [desc(SessionListField.LastActivity)];
const ONE_TO_TEN = "from_1_to_10" satisfies SessionCostBucketId;

const TIE_ROWS: readonly SessionListParityRow[] = [
  row({ key: "tie-b", repositoryFullName: "org/tie", costUsd: 3 }),
  row({ key: "tie-a", repositoryFullName: "org/tie", costUsd: 3 }),
];
const TIE_KEYS = TIE_ROWS.map((tied) => tied.key);
const TIE_BY_ID_DESC = ["tie-b", "tie-a"];

const TIE_SCENARIO: SessionListParityScenario = {
  name: "tie",
  rows: TIE_ROWS,
  cases: [
    divergence(
      "tie, last activity asc",
      SessionListKnownDivergence.TieOrderByHostIdentity,
      [],
      [asc(SessionListField.LastActivity)],
      { byHostIdentityDesc: TIE_KEYS },
      TIE_BY_ID_DESC
    ),
    divergence(
      "tie, one repository, last activity asc",
      SessionListKnownDivergence.TieOrderByHostIdentity,
      [anyOf(SessionListField.Repo, ["org/tie"])],
      [asc(SessionListField.LastActivity)],
      { byHostIdentityDesc: TIE_KEYS },
      TIE_BY_ID_DESC
    ),
  ],
};

const RECENCY_TIE_ROWS: readonly SessionListParityRow[] = [
  row({ key: "recent-a", updatedAt: "2026-06-12T09:00:00.000Z" }),
  row({ key: "recent-b" }),
];
const RECENCY_TIE_KEYS = RECENCY_TIE_ROWS.map((tied) => tied.key);
const RECENCY_TIE_BY_CURSOR = ["recent-a", "recent-b"];

const RECENCY_TIE_SCENARIO: SessionListParityScenario = {
  name: "hydrated tie by cursor order",
  rows: RECENCY_TIE_ROWS,
  cases: [
    divergence(
      "hydrated tie, cost asc",
      SessionListKnownDivergence.HydratedTieByCursorOrder,
      [],
      [asc(SessionListField.Cost)],
      { byHostIdentityDesc: RECENCY_TIE_KEYS },
      RECENCY_TIE_BY_CURSOR
    ),
    divergence(
      "hydrated tie, one harness, last activity asc",
      SessionListKnownDivergence.HydratedTieByCursorOrder,
      [anyOf(SessionListField.Harness, [Harness.Claude])],
      [asc(SessionListField.LastActivity)],
      { byHostIdentityDesc: RECENCY_TIE_KEYS },
      RECENCY_TIE_BY_CURSOR
    ),
  ],
};

const NULL_ROWS: readonly SessionListParityRow[] = [
  row({
    key: "n1",
    model: "amber",
    costUsd: 1,
    lastActivityAt: "2026-06-12T08:00:00.000Z",
  }),
  row({
    key: "n2",
    model: null,
    costUsd: null,
    lastActivityAt: "2026-06-12T09:00:00.000Z",
  }),
  row({
    key: "n3",
    model: "birch",
    costUsd: 3,
    lastActivityAt: "2026-06-12T10:00:00.000Z",
  }),
];

const NULL_SCENARIO: SessionListParityScenario = {
  name: "null ordering",
  rows: NULL_ROWS,
  cases: [
    conform(
      "null model, model asc",
      [],
      [asc(SessionListField.Model)],
      ["n1", "n3", "n2"]
    ),
    conform(
      "null cost, cost asc",
      [],
      [asc(SessionListField.Cost)],
      ["n1", "n3", "n2"]
    ),
    conform(
      "null model, model desc",
      [],
      [desc(SessionListField.Model)],
      ["n3", "n1", "n2"]
    ),
  ],
};

const OWNER_ROWS: readonly SessionListParityRow[] = [
  row({ key: "o1", owner: A, lastActivityAt: "2026-06-12T08:00:00.000Z" }),
  row({ key: "o2", owner: B, lastActivityAt: "2026-06-12T09:00:00.000Z" }),
];

const OWNER_SCENARIO: SessionListParityScenario = {
  name: "owner collation",
  rows: OWNER_ROWS,
  cases: [
    conform("owner asc", [], [asc(SessionListField.User)], ["o2", "o1"]),
    refusal(
      "assignee asc",
      [],
      [asc(SessionListField.Assignee)],
      ["o2", "o1"],
      ListQueryRefusal.UnsupportedField
    ),
  ],
};

const MIXED_CASE_ROWS: readonly SessionListParityRow[] = [
  row({ key: "c1", model: "Beta", lastActivityAt: "2026-06-12T08:00:00.000Z" }),
  row({
    key: "c2",
    model: "alpha",
    lastActivityAt: "2026-06-12T09:00:00.000Z",
  }),
];

const MIXED_CASE_SCENARIO: SessionListParityScenario = {
  name: "mixed-case model",
  rows: MIXED_CASE_ROWS,
  cases: [
    conform(
      "model asc, mixed case",
      [],
      [asc(SessionListField.Model)],
      ["c2", "c1"]
    ),
  ],
};

const DATE_ROWS: readonly SessionListParityRow[] = [
  row({
    key: "d1",
    startedAt: "2026-06-15T02:00:00.000Z",
    lastActivityAt: "2026-06-15T03:00:00.000Z",
  }),
  row({
    key: "d2",
    startedAt: "2026-06-15T08:00:00.000Z",
    lastActivityAt: "2026-06-15T09:00:00.000Z",
  }),
];

const DATE_SCENARIO: SessionListParityScenario = {
  name: "date time zone",
  rows: DATE_ROWS,
  cases: [
    {
      ...conform(
        "offsetless window",
        [
          between(
            SessionListField.LastActivity,
            "2026-06-15T00:00:00",
            "2026-06-15T23:59:59"
          ),
        ],
        byLastActivity,
        ["d2", "d1"]
      ),
      timeZones: { cloud: "UTC", desktop: "America/Chicago" },
    },
  ],
};

const STATUS_ROWS: readonly SessionListParityRow[] = [
  row({
    key: "r1",
    status: SESSION_STATUS.ACTIVE,
    lastActivityAt: "2026-06-12T08:00:00.000Z",
    endedAt: "2026-06-12T08:00:00.000Z",
  }),
  row({
    key: "r2",
    status: SESSION_STATUS.ACTIVE,
    lastActivityAt: "2026-06-12T09:00:00.000Z",
    endedAt: null,
  }),
  row({
    key: "r3",
    status: SESSION_STATUS.INACTIVE,
    lastActivityAt: "2026-06-12T10:00:00.000Z",
  }),
];

const STATUS_SCENARIO: SessionListParityScenario = {
  name: "ended active row status filtering",
  rows: STATUS_ROWS,
  cases: [
    conform(
      "ended active row, status active",
      [anyOf(SessionListField.Status, [SESSION_STATUS.ACTIVE])],
      byLastActivity,
      ["r2", "r1"]
    ),
    conform(
      "ended active row, status inactive",
      [anyOf(SessionListField.Status, [SESSION_STATUS.INACTIVE])],
      byLastActivity,
      ["r3"]
    ),
  ],
};

const EVIDENCE_DIVERGENCE_ROWS: readonly SessionListParityRow[] = [
  row({ key: "m1", model: null, lastActivityAt: "2026-06-12T08:00:00.000Z" }),
  row({
    key: "m2",
    pullRequest: SessionListParityPullRequest.AuthoredWithoutBranch,
    lastActivityAt: "2026-06-12T09:00:00.000Z",
  }),
  row({
    key: "m3",
    turns: 1,
    costUsd: null,
    sessionTotalCostUsd: 4,
    lastActivityAt: "2026-06-12T10:00:00.000Z",
  }),
];

const EVIDENCE_DIVERGENCE_SCENARIO: SessionListParityScenario = {
  name: "evidence divergences",
  rows: EVIDENCE_DIVERGENCE_ROWS,
  cases: [
    divergence(
      "unknown model",
      SessionListKnownDivergence.ModelUnknownFold,
      [anyOf(SessionListField.Model, ["unknown"])],
      byLastActivity,
      { keys: [] },
      ["m1"]
    ),
    divergence(
      "authored PR without a branch",
      SessionListKnownDivergence.PullRequestWithoutBranch,
      [anyOf(SessionListField.PrAssociation, [SessionPrAssociationId.HasPr])],
      byLastActivity,
      { keys: ["m2"] },
      []
    ),
    divergence(
      "cost on the session total only",
      SessionListKnownDivergence.CostSource,
      [anyOf(SessionListField.Cost, [ONE_TO_TEN])],
      byLastActivity,
      { keys: ["m3"] },
      []
    ),
  ],
};

export const SESSION_LIST_PARITY_DIVERGENCE_SCENARIOS: readonly SessionListParityScenario[] =
  [
    TIE_SCENARIO,
    RECENCY_TIE_SCENARIO,
    NULL_SCENARIO,
    OWNER_SCENARIO,
    MIXED_CASE_SCENARIO,
    DATE_SCENARIO,
    STATUS_SCENARIO,
    EVIDENCE_DIVERGENCE_SCENARIO,
  ];
