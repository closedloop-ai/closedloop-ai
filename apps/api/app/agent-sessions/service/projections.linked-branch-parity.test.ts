import {
  LINKED_BRANCH_FIXTURE_DEFAULT_BRANCH,
  LINKED_BRANCH_FIXTURE_REPOSITORY,
  LINKED_BRANCH_PARITY_CASES,
  type LinkedBranchFixtureLink,
  LinkedBranchFixtureLinkKind,
  linkedBranchFixtureLinksInReadOrder,
} from "@repo/api/src/session-linked-branch-parity.test-fixtures";
import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  BranchLifecycleBoundaryKind,
  BranchParticipationKind,
} from "@repo/api/src/types/branch";
import {
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSessionListRecord,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { agentSessionsService } from "../service";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("./session-list-compiled-read", async () => {
  const { compiledSessionListReadModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return compiledSessionListReadModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

describe("linked-branch parity (cloud read, ISS-13181)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  for (const parityCase of LINKED_BRANCH_PARITY_CASES) {
    it(parityCase.name, async () => {
      const item = await findFirstSession(
        linkedBranchFixtureLinksInReadOrder(parityCase.links).flatMap(
          toSourceLinks
        )
      );
      expect(item?.branch ?? null).toBe(parityCase.expected);
    });
  }
});

function toSourceLinks(link: LinkedBranchFixtureLink) {
  if (
    link.kind === LinkedBranchFixtureLinkKind.CommittedBranch ||
    link.branchName === LINKED_BRANCH_FIXTURE_DEFAULT_BRANCH
  ) {
    return [];
  }
  return [toSourceLink(link)];
}

function toSourceLink(link: LinkedBranchFixtureLink) {
  const target = {
    id: `branch-artifact-${link.branchName}`,
    name: link.branchName,
    type: ArtifactType.Branch,
    branch: {
      repository: { fullName: LINKED_BRANCH_FIXTURE_REPOSITORY },
      currentPullRequestDetail: null,
    },
  };
  switch (link.kind) {
    case LinkedBranchFixtureLinkKind.WroteBranch:
      return branchLink(link, target, BranchParticipationKind.Wrote);
    case LinkedBranchFixtureLinkKind.CommittedBranch:
      throw new Error(`fixture link ${link.id} has no cloud row`);
    case LinkedBranchFixtureLinkKind.WorkspaceBranch:
      return branchLink(link, target, null);
    case LinkedBranchFixtureLinkKind.AuthoredPullRequest:
      return prLink(
        link,
        target,
        SessionPrRelationType.Created,
        BranchParticipationKind.Wrote
      );
    case LinkedBranchFixtureLinkKind.ReviewedPullRequest:
      return prLink(
        link,
        target,
        SessionPrRelationType.Reviewed,
        BranchParticipationKind.Reviewed
      );
    case LinkedBranchFixtureLinkKind.ReferencedPullRequest:
      return prLink(link, target, SessionPrRelationType.Referenced, null);
    default: {
      const exhaustive: never = link.kind;
      throw new Error(`unmapped fixture link kind ${String(exhaustive)}`);
    }
  }
}

function branchLink(
  link: LinkedBranchFixtureLink,
  target: object,
  branchParticipation: BranchParticipationKind | null
) {
  return {
    id: link.id,
    createdAt: new Date(link.createdAt),
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionBranch,
      branchName: link.branchName,
      branchRepositoryFullName: LINKED_BRANCH_FIXTURE_REPOSITORY,
    },
    branchParticipation,
    branchParticipationObservedAt: participationObservedAt(
      link,
      branchParticipation
    ),
    target,
  };
}

function prLink(
  link: LinkedBranchFixtureLink,
  target: object,
  relation: SessionPrRelationType,
  branchParticipation: BranchParticipationKind | null
) {
  return {
    id: link.id,
    createdAt: new Date(link.createdAt),
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionPr,
      relationTypes: [relation],
      repositoryFullName: LINKED_BRANCH_FIXTURE_REPOSITORY,
      prNumber: link.prNumber,
      source: "DETERMINISTIC",
      confidence: 1.0,
      extractorVersion: 1,
      ...(relation === SessionPrRelationType.Created && link.observedAt
        ? {
            branchLifecycleEvents: [
              {
                kind: BranchLifecycleBoundaryKind.PrRaised,
                observedAt: link.observedAt,
              },
            ],
          }
        : {}),
    },
    branchParticipation,
    branchParticipationObservedAt: participationObservedAt(
      link,
      branchParticipation
    ),
    target,
  };
}

function participationObservedAt(
  link: LinkedBranchFixtureLink,
  branchParticipation: BranchParticipationKind | null
): Date | null {
  return branchParticipation && link.observedAt
    ? new Date(link.observedAt)
    : null;
}

async function findFirstSession(sourceLinks: unknown[]) {
  installDb({
    sessionDetail: {
      findMany: vi.fn().mockResolvedValue([
        buildSessionListRecord({
          pullRequests: [],
          baseBranch: null,
          artifact: {
            name: "Linked-branch parity session",
            status: "completed",
            slug: "SES-PARITY",
            project: null,
            sourceLinks,
          },
        }),
      ]),
      count: vi.fn().mockResolvedValue(1),
    },
  });
  const result = await agentSessionsService.findSessions({
    organizationId: "org-1",
    filters: {},
  });
  return result.items[0];
}
