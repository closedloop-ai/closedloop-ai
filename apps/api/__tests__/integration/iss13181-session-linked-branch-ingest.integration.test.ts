import {
  LINKED_BRANCH_FIXTURE_REPOSITORY,
  LINKED_BRANCH_PARITY_CASES,
  type LinkedBranchFixtureLink,
  LinkedBranchFixtureLinkKind,
  type LinkedBranchParityCase,
} from "@repo/api/src/session-linked-branch-parity.test-fixtures";
import { BranchLifecycleBoundaryKind } from "@repo/api/src/types/branch";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  SessionPrRelationType,
  type SyncedArtifactRef,
  type SyncedSessionPrRef,
} from "@repo/api/src/types/session-artifact-link";
import { withDb } from "@repo/database";
import { describe, expect, it } from "vitest";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { joinAmbientTransactionForSessionSyncWrites } from "../utils/db-helpers";
import { baseFixture, syncSession } from "./agent-session-pr-sync-helpers";

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const EXTERNAL_SESSION_ID = "iss-13181-linked-branch-ingest";
const GIT_PUSH_METHOD = "git_push";
const GIT_COMMIT_METHOD = "git_commit";
const GIT_CHECKOUT_METHOD = "git_checkout";
const GH_PR_CREATE_METHOD = "gh_pr_create";

const ONE_SYNC_CASES = LINKED_BRANCH_PARITY_CASES.filter(isOneSyncCase);

describeIfDb("linked branch through real ingest (ISS-13181)", () => {
  it("covers the one-sync cases of the shared table", () => {
    expect(ONE_SYNC_CASES.length).toBeGreaterThan(0);
  });

  for (const parityCase of ONE_SYNC_CASES) {
    it(parityCase.name, async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const fx = await baseFixture();
        await syncSession({
          ...fx,
          externalSessionId: EXTERNAL_SESSION_ID,
          artifactRefs: parityCase.links.flatMap(toDesktopArtifactRefs),
          prRefs: parityCase.links.flatMap(toDesktopPrRefs),
        });
        const sessionArtifactId = await readSessionArtifactId(
          fx.computeTargetId,
          EXTERNAL_SESSION_ID
        );

        const [item] = await agentSessionsService.listByArtifactIds(
          fx.organizationId,
          [sessionArtifactId]
        );
        const detail = await agentSessionsService.findSessionDetail({
          organizationId: fx.organizationId,
          id: sessionArtifactId,
        });

        expect(item?.branch ?? null).toBe(parityCase.expected);
        expect(detail?.branch ?? null).toBe(parityCase.expected);
      });
    });
  }
});

function isOneSyncCase(parityCase: LinkedBranchParityCase): boolean {
  const createdAt = parityCase.links[0]?.createdAt;
  const observedAts = parityCase.links.map((link) => link.observedAt);
  return (
    parityCase.links.every((link) => link.createdAt === createdAt) &&
    observedAts.every((observedAt) => observedAt !== null) &&
    new Set(observedAts).size === observedAts.length
  );
}

function toDesktopArtifactRefs(
  link: LinkedBranchFixtureLink
): SyncedArtifactRef[] {
  const observedAt = observedAtOf(link);
  switch (link.kind) {
    case LinkedBranchFixtureLinkKind.WroteBranch:
      return [branchRef(link, GIT_PUSH_METHOD, ArtifactRefRelation.Created)];
    case LinkedBranchFixtureLinkKind.CommittedBranch:
      return [branchRef(link, GIT_COMMIT_METHOD, ArtifactRefRelation.Created)];
    case LinkedBranchFixtureLinkKind.WorkspaceBranch:
      return [
        branchRef(link, GIT_CHECKOUT_METHOD, ArtifactRefRelation.Workspace),
      ];
    case LinkedBranchFixtureLinkKind.AuthoredPullRequest:
      return [
        branchRef(link, GH_PR_CREATE_METHOD, ArtifactRefRelation.Created),
        pullRequestRef(link, GH_PR_CREATE_METHOD, ArtifactRefRelation.Created, [
          { kind: BranchLifecycleBoundaryKind.PrRaised, observedAt },
        ]),
      ];
    case LinkedBranchFixtureLinkKind.ReviewedPullRequest:
      return [
        pullRequestRef(
          link,
          ArtifactRefMethod.PrReviewCommand,
          ArtifactRefRelation.Reviewed,
          [{ kind: BranchLifecycleBoundaryKind.ReadOnlyReference, observedAt }]
        ),
      ];
    case LinkedBranchFixtureLinkKind.ReferencedPullRequest:
      return [
        pullRequestRef(
          link,
          ArtifactRefMethod.PrUrlInToolUse,
          ArtifactRefRelation.Referenced,
          []
        ),
      ];
    default: {
      const exhaustive: never = link.kind;
      throw new Error(`unmapped fixture link kind ${String(exhaustive)}`);
    }
  }
}

function toDesktopPrRefs(link: LinkedBranchFixtureLink): SyncedSessionPrRef[] {
  const observedAt = observedAtOf(link);
  switch (link.kind) {
    case LinkedBranchFixtureLinkKind.AuthoredPullRequest:
      return [
        prRef(link, SessionPrRelationType.Created, [
          { kind: BranchLifecycleBoundaryKind.PrRaised, observedAt },
        ]),
      ];
    case LinkedBranchFixtureLinkKind.ReviewedPullRequest:
      return [
        prRef(link, SessionPrRelationType.Reviewed, [
          { kind: BranchLifecycleBoundaryKind.ReadOnlyReference, observedAt },
        ]),
      ];
    case LinkedBranchFixtureLinkKind.ReferencedPullRequest:
      return [prRef(link, SessionPrRelationType.Referenced, [])];
    default:
      return [];
  }
}

function branchRef(
  link: LinkedBranchFixtureLink,
  method: string,
  relation: ArtifactRefRelation
): SyncedArtifactRef {
  const observedAt = observedAtOf(link);
  return {
    kind: "branch",
    repositoryFullName: LINKED_BRANCH_FIXTURE_REPOSITORY,
    branchName: link.branchName,
    method,
    relation,
    observedAt,
    branchLifecycleEvents: [
      {
        kind:
          relation === ArtifactRefRelation.Created
            ? BranchLifecycleBoundaryKind.BranchWrite
            : BranchLifecycleBoundaryKind.ReadOnlyReference,
        observedAt,
      },
    ],
  };
}

function pullRequestRef(
  link: LinkedBranchFixtureLink,
  method: string,
  relation: ArtifactRefRelation,
  branchLifecycleEvents: {
    kind: BranchLifecycleBoundaryKind;
    observedAt: string;
  }[]
): SyncedArtifactRef {
  return {
    kind: "pull_request",
    repositoryFullName: LINKED_BRANCH_FIXTURE_REPOSITORY,
    prNumber: prNumberOf(link),
    branchName: link.branchName,
    method,
    relation,
    observedAt: observedAtOf(link),
    ...(branchLifecycleEvents.length > 0 ? { branchLifecycleEvents } : {}),
  };
}

function prRef(
  link: LinkedBranchFixtureLink,
  relationType: SessionPrRelationType,
  branchLifecycleEvents: {
    kind: BranchLifecycleBoundaryKind;
    observedAt: string;
  }[]
): SyncedSessionPrRef {
  return {
    repositoryFullName: LINKED_BRANCH_FIXTURE_REPOSITORY,
    prNumber: prNumberOf(link),
    relationType,
    ...(branchLifecycleEvents.length > 0 ? { branchLifecycleEvents } : {}),
  };
}

function observedAtOf(link: LinkedBranchFixtureLink): string {
  if (link.observedAt === null) {
    throw new Error(`fixture link ${link.id} has no observed time`);
  }
  return link.observedAt;
}

function prNumberOf(link: LinkedBranchFixtureLink): number {
  if (link.prNumber === undefined) {
    throw new Error(`fixture PR link ${link.id} has no PR number`);
  }
  return link.prNumber;
}

async function readSessionArtifactId(
  computeTargetId: string,
  externalSessionId: string
): Promise<string> {
  const session = await withDb((db) =>
    db.sessionDetail.findUniqueOrThrow({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId,
        },
      },
      select: { artifactId: true },
    })
  );
  return session.artifactId;
}
