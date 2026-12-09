import assert from "node:assert/strict";
import {
  collectSessionPrEvidence,
  resolveSessionPrAdmissionIdentity,
  SessionPrRelationType,
  toSessionPrEvidenceRecords,
} from "@repo/api/src/types/session-artifact-link";
import { SessionPrLifecycleStatus } from "@repo/lib/session-trace/derivation";
import { test } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import {
  localSessionHasPr,
  localSessionPullRequests,
} from "../src/main/session/local-session-pull-requests.js";

const REPO_A = "acme/repo-a";
const REPO_B = "acme/repo-b";

function session(
  overrides: Partial<SyncedAgentSession> & { externalSessionId: string }
): SyncedAgentSession {
  return {
    name: `Session ${overrides.externalSessionId}`,
    status: "completed",
    harness: "claude",
    cwd: `/tmp/${overrides.externalSessionId}`,
    model: "gpt-test",
    startedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T01:00:00.000Z",
    endedAt: "2026-01-01T02:00:00.000Z",
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...overrides,
  };
}

test("orphaned CREATED write is suppressed from BOTH prs and prRefs", () => {
  const s = session({
    externalSessionId: "orphan-both",
    branch: null,
    attribution: { repositoryFullName: REPO_A },
    prs: [{ num: 42, title: "old", status: SessionPrLifecycleStatus.Unknown }],
    prRefs: [
      {
        repositoryFullName: REPO_A,
        prNumber: 42,
        relationType: SessionPrRelationType.Created,
      },
    ],
  });

  assert.deepEqual(localSessionPullRequests(s), []);
  assert.equal(localSessionHasPr(s), false);
});

test("repo-A branch does not vouch for a CREATED write in repo B", () => {
  const s = session({
    externalSessionId: "cross-repo",
    branch: "feat/in-repo-a",
    attribution: { repositoryFullName: REPO_A },
    prRefs: [
      {
        repositoryFullName: REPO_A,
        prNumber: 1,
        relationType: SessionPrRelationType.Created,
      },
      {
        repositoryFullName: REPO_B,
        prNumber: 2,
        relationType: SessionPrRelationType.Created,
      },
    ],
  });

  const prs = localSessionPullRequests(s);
  assert.deepEqual(
    prs.map((pr) => pr.num),
    [1]
  );
});

test("same PR number in two repos renders as two distinct rows", () => {
  const s = session({
    externalSessionId: "same-number-two-repos",
    branch: null,
    prRefs: [
      {
        repositoryFullName: REPO_A,
        prNumber: 42,
        relationType: SessionPrRelationType.Referenced,
      },
      {
        repositoryFullName: REPO_B,
        prNumber: 42,
        relationType: SessionPrRelationType.Referenced,
      },
    ],
  });

  const prs = localSessionPullRequests(s);
  assert.equal(prs.length, 2);
  assert.deepEqual(prs.map((pr) => pr.title).sort(), [
    `${REPO_A}#42`,
    `${REPO_B}#42`,
  ]);
});

test("duplicate refs for the same repo+number fold to one row", () => {
  const s = session({
    externalSessionId: "dup-same-repo",
    branch: null,
    prRefs: [
      {
        repositoryFullName: REPO_A,
        prNumber: 7,
        relationType: SessionPrRelationType.Referenced,
      },
      {
        repositoryFullName: REPO_A,
        prNumber: 7,
        relationType: SessionPrRelationType.Referenced,
      },
    ],
  });

  assert.equal(localSessionPullRequests(s).length, 1);
});

test("ISS-4922: refs whose repo differs only by .git / slash wrapping fold to one row", () => {
  const s = session({
    externalSessionId: "dup-repo-spelling",
    branch: null,
    prRefs: [
      {
        repositoryFullName: `${REPO_A}.git`,
        prNumber: 7,
        relationType: SessionPrRelationType.Referenced,
      },
      {
        repositoryFullName: `/${REPO_A}/`,
        prNumber: 7,
        relationType: SessionPrRelationType.Referenced,
      },
      {
        repositoryFullName: REPO_A,
        prNumber: 7,
        relationType: SessionPrRelationType.Referenced,
      },
    ],
  });

  assert.equal(localSessionPullRequests(s).length, 1);
});

test("ISS-4922: a .git-suffixed CREATED ref is vouched for by the same repo's branch", () => {
  const s = session({
    externalSessionId: "branch-repo-spelling",
    branch: "feat/in-repo-a",
    attribution: { repositoryFullName: REPO_A },
    prRefs: [
      {
        repositoryFullName: `${REPO_A}.git`,
        prNumber: 11,
        relationType: SessionPrRelationType.Created,
      },
    ],
  });

  assert.deepEqual(
    localSessionPullRequests(s).map((pr) => pr.num),
    [11]
  );
});

test("legacy prs row and same-number ref fold to one row", () => {
  const s = session({
    externalSessionId: "legacy-and-ref",
    branch: "feat/x",
    attribution: { repositoryFullName: REPO_A },
    prs: [
      { num: 9, title: "lifecycle", status: SessionPrLifecycleStatus.Open },
    ],
    prRefs: [
      {
        repositoryFullName: REPO_A,
        prNumber: 9,
        relationType: SessionPrRelationType.Created,
      },
    ],
  });

  const prs = localSessionPullRequests(s);
  assert.equal(prs.length, 1);
  assert.equal(prs[0]?.num, 9);
  assert.equal(prs[0]?.status, SessionPrLifecycleStatus.Open);
});

test("REFERENCED ref renders without a resolved branch", () => {
  const s = session({
    externalSessionId: "referenced-no-branch",
    branch: null,
    prRefs: [
      {
        repositoryFullName: REPO_A,
        prNumber: 100,
        relationType: SessionPrRelationType.Referenced,
      },
    ],
  });

  assert.equal(localSessionPullRequests(s).length, 1);
});

test("unknown branch repo falls back to session-wide branch presence", () => {
  const s = session({
    externalSessionId: "unknown-branch-repo",
    branch: "feat/x",
    prRefs: [
      {
        repositoryFullName: REPO_A,
        prNumber: 5,
        relationType: SessionPrRelationType.Created,
      },
    ],
  });

  assert.equal(localSessionPullRequests(s).length, 1);
});

const GATE_ON = true;
const GATE_OFF = false;

function referencedOnlySession(): SyncedAgentSession {
  return session({
    externalSessionId: "iss4922-referenced-only",
    branch: null,
    prRefs: [
      {
        repositoryFullName: REPO_A,
        prNumber: 99,
        relationType: SessionPrRelationType.Referenced,
      },
    ],
  });
}

test("ISS-4922: the gate is OFF by default, preserving the pre-gate pill", () => {
  const s = referencedOnlySession();
  assert.equal(localSessionPullRequests(s).length, 1);
  assert.equal(localSessionPullRequests(s, GATE_OFF).length, 1);
  assert.equal(localSessionHasPr(s, GATE_OFF), true);
});

test("ISS-4922: gate ON drops a REFERENCED-only ref, matching the cloud", () => {
  const s = referencedOnlySession();
  assert.deepEqual(localSessionPullRequests(s, GATE_ON), []);
  assert.equal(localSessionHasPr(s, GATE_ON), false);
});

test("ISS-4922: gate ON drops a REVIEWED-only ref (a reviewer authored no PR)", () => {
  const s = session({
    externalSessionId: "iss4922-reviewed-only",
    branch: null,
    prRefs: [
      {
        repositoryFullName: REPO_A,
        prNumber: 12,
        relationType: SessionPrRelationType.Reviewed,
      },
    ],
  });

  assert.deepEqual(localSessionPullRequests(s, GATE_ON), []);
});

test("ISS-4922: gate ON keeps an authored CREATED ref", () => {
  const s = session({
    externalSessionId: "iss4922-created",
    branch: "feat/x",
    attribution: { repositoryFullName: REPO_A },
    prRefs: [
      {
        repositoryFullName: REPO_A,
        prNumber: 5,
        relationType: SessionPrRelationType.Created,
      },
    ],
  });

  assert.deepEqual(
    localSessionPullRequests(s, GATE_ON).map((pr) => pr.num),
    [5]
  );
});

test("ISS-4922: gate ON drops the legacy blob twin an adjudicating ref rejects", () => {
  const s = session({
    externalSessionId: "iss4922-legacy-twin",
    branch: null,
    attribution: { repositoryFullName: REPO_A },
    prs: [
      {
        num: 99,
        title: "Referenced PR",
        status: SessionPrLifecycleStatus.Unknown,
      },
    ],
    prRefs: [
      {
        repositoryFullName: REPO_A,
        prNumber: 99,
        relationType: SessionPrRelationType.Referenced,
      },
    ],
  });

  assert.deepEqual(localSessionPullRequests(s, GATE_ON), []);
});

test("ISS-4922: gate ON KEEPS a legacy PR no ref adjudicates (incomplete evidence)", () => {
  const s = session({
    externalSessionId: "iss4922-unadjudicated-legacy",
    branch: null,
    attribution: { repositoryFullName: REPO_A },
    prs: [
      {
        num: 1234,
        title: "Uncorroborated PR",
        status: SessionPrLifecycleStatus.Unknown,
      },
    ],
    prRefs: [
      {
        repositoryFullName: REPO_A,
        prNumber: 99,
        relationType: SessionPrRelationType.Referenced,
      },
    ],
  });

  assert.deepEqual(
    localSessionPullRequests(s, GATE_ON).map((pr) => pr.num),
    [1234]
  );
});

test("ISS-4922: the Local lane's verdict matches the shared adjudicator for every relation type", () => {
  for (const relationType of [
    SessionPrRelationType.Created,
    SessionPrRelationType.Referenced,
    SessionPrRelationType.Reviewed,
  ]) {
    const refs = [
      {
        repositoryFullName: REPO_A,
        prNumber: 77,
        relationType,
      },
    ];
    const s = session({
      externalSessionId: `iss4922-parity-${relationType}`,
      branch: "feat/x",
      attribution: { repositoryFullName: REPO_A },
      prs: [
        { num: 77, title: "PR 77", status: SessionPrLifecycleStatus.Unknown },
      ],
      prRefs: refs,
    });

    const sharedVerdict = resolveSessionPrAdmissionIdentity(
      { prNumber: 77, repositoryFullName: REPO_A },
      collectSessionPrEvidence(toSessionPrEvidenceRecords(refs))
    );
    const laneAdmitted = localSessionPullRequests(s, GATE_ON).length > 0;

    assert.equal(
      laneAdmitted,
      sharedVerdict !== null,
      `Local lane and the shared gate disagree for relationType=${relationType}`
    );
  }
});
