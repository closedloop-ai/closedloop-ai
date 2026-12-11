import { LinkType } from "@repo/api/src/types/artifact";
import {
  BranchLifecycleBoundaryKind,
  BranchParticipationKind,
} from "@repo/api/src/types/branch";
import {
  ArtifactRefMethod,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  linkedPrNumbers,
  persistSessionPrLinks,
  prRef,
  SESSION_PR_LINK_REPO,
  type SessionPrLinkFixture,
  seedSessionPrLinkFixture,
  sessionPrLinkMetadata,
  sessionPrLinkRow,
} from "@/__tests__/support/agent-sessions/session-pr-links.test-harness";
import { autoRollbackTransaction } from "@/__tests__/utils/db-helpers";
import { SessionPrLinkWriteMode } from "./session-pr-link-merge";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

describeIfDb("ISS-9859: paginated PR-link Merge arm (real Postgres)", () => {
  it("adds a later page's identity without dropping the page-0 identities", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistSessionPrLinks(
        fixture,
        [prRef(1), prRef(2)],
        SessionPrLinkWriteMode.Replace
      );
      await persistSessionPrLinks(
        fixture,
        [prRef(3)],
        SessionPrLinkWriteMode.Merge
      );

      expect(await linkedPrNumbers(fixture)).toEqual([1, 2, 3]);
    });
  });

  it("derives link-level relationTypes from the FOLDED refs, not the incoming slice", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistSessionPrLinks(
        fixture,
        [prRef(1, SessionPrRelationType.Created)],
        SessionPrLinkWriteMode.Replace
      );
      await persistSessionPrLinks(
        fixture,
        [prRef(2, SessionPrRelationType.Reviewed)],
        SessionPrLinkWriteMode.Merge
      );

      const metadata = await sessionPrLinkMetadata(fixture, "branch-1");
      expect(metadata.relationTypes).toEqual([
        SessionPrRelationType.Created,
        SessionPrRelationType.Reviewed,
      ]);
    });
  });

  it("withholds a prose relation for an identity a stored strong ref already claims", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistSessionPrLinks(
        fixture,
        [prRef(1, SessionPrRelationType.Created)],
        SessionPrLinkWriteMode.Replace
      );
      await persistSessionPrLinks(
        fixture,
        [
          {
            ...prRef(1, SessionPrRelationType.Referenced),
            method: ArtifactRefMethod.PrMentionInProse,
          },
        ],
        SessionPrLinkWriteMode.Merge
      );

      const metadata = await sessionPrLinkMetadata(fixture, "branch-1");
      expect(metadata.relationTypes).toEqual([SessionPrRelationType.Created]);
      const prRefs = metadata.prRefs as { method?: string }[];
      expect(prRefs[0]).not.toHaveProperty("method");
    });
  });

  it("keeps branchLifecycleEvents a page-0 part wrote on a non-branchLinked link", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistSessionPrLinks(
        fixture,
        [
          {
            ...prRef(1),
            branchLifecycleEvents: [
              {
                kind: BranchLifecycleBoundaryKind.PrRaised,
                observedAt: "2026-05-20T17:01:00.000Z",
                evidenceId: "desktop-artifact-link:pr-create",
              },
            ],
          },
        ],
        SessionPrLinkWriteMode.Replace
      );
      await persistSessionPrLinks(
        fixture,
        [prRef(2)],
        SessionPrLinkWriteMode.Merge
      );

      const metadata = await sessionPrLinkMetadata(fixture, "branch-1");
      expect(metadata.branchLifecycleEvents).toEqual([
        expect.objectContaining({ kind: BranchLifecycleBoundaryKind.PrRaised }),
      ]);
    });
  });

  it("preserves a stored branch projection when the later page's ref has no association", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();
      await withDb((db) =>
        db.artifactLink.create({
          data: {
            organizationId: fixture.organizationId,
            sourceId: fixture.sessionArtifactId,
            targetId: fixture.branchArtifactIds["branch-1"],
            linkType: LinkType.RelatesTo,
            branchParticipation: BranchParticipationKind.Wrote,
            branchParticipationMethod: ArtifactRefMethod.PrCreateOutput,
            branchParticipationObservedAt: new Date("2026-05-20T17:01:00.000Z"),
            metadata: {
              linkKind: SessionArtifactLinkKind.SessionPr,
              linkKinds: [SessionArtifactLinkKind.SessionPr],
              branchName: "feat/x",
              branchParticipation: BranchParticipationKind.Wrote,
              relationTypes: [SessionPrRelationType.Created],
              prRefs: [
                {
                  repositoryFullName: SESSION_PR_LINK_REPO,
                  prNumber: 1,
                  relationTypes: [SessionPrRelationType.Created],
                },
              ],
            },
          },
          select: { id: true },
        })
      );

      await persistSessionPrLinks(
        fixture,
        [prRef(2)],
        SessionPrLinkWriteMode.Merge
      );

      const link = await sessionPrLinkRow(fixture, "branch-1");
      expect(link.branchParticipation).toBe(BranchParticipationKind.Wrote);
      expect(link.branchParticipationMethod).toBe(
        ArtifactRefMethod.PrCreateOutput
      );
      expect(link.branchParticipationObservedAt).not.toBeNull();
      expect(link.metadata).toMatchObject({ branchName: "feat/x" });
    });
  });

  it("keeps the session_branch kind, not just the projection, on a PR-head link", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();
      await withDb((db) =>
        db.artifactLink.create({
          data: {
            organizationId: fixture.organizationId,
            sourceId: fixture.sessionArtifactId,
            targetId: fixture.branchArtifactIds["branch-1"],
            linkType: LinkType.RelatesTo,
            branchParticipation: BranchParticipationKind.Wrote,
            branchParticipationMethod: ArtifactRefMethod.PrCreateOutput,
            branchParticipationObservedAt: new Date("2026-05-20T17:01:00.000Z"),
            metadata: {
              linkKind: SessionArtifactLinkKind.SessionBranch,
              linkKinds: [
                SessionArtifactLinkKind.SessionBranch,
                SessionArtifactLinkKind.SessionPr,
              ],
              branchName: "feat/x",
              branchParticipation: BranchParticipationKind.Wrote,
              relationTypes: [SessionPrRelationType.Created],
              prRefs: [
                {
                  repositoryFullName: SESSION_PR_LINK_REPO,
                  prNumber: 1,
                  relationTypes: [SessionPrRelationType.Created],
                },
              ],
            },
          },
          select: { id: true },
        })
      );

      await persistSessionPrLinks(
        fixture,
        [
          {
            ...prRef(1, SessionPrRelationType.Referenced),
            method: ArtifactRefMethod.PrMentionInProse,
          },
        ],
        SessionPrLinkWriteMode.Merge
      );

      const metadata = await sessionPrLinkMetadata(fixture, "branch-1");
      expect(metadata.linkKinds).toContain(
        SessionArtifactLinkKind.SessionBranch
      );
      expect(metadata).toMatchObject({ branchName: "feat/x" });
    });
  });

  it("COUNTERFACTUAL: the same later page under Replace writes SLICE-ONLY relationTypes", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistSessionPrLinks(
        fixture,
        [prRef(1, SessionPrRelationType.Created)],
        SessionPrLinkWriteMode.Replace
      );
      await persistSessionPrLinks(
        fixture,
        [prRef(2, SessionPrRelationType.Reviewed)],
        SessionPrLinkWriteMode.Replace
      );

      const metadata = await sessionPrLinkMetadata(fixture, "branch-1");
      expect(metadata.relationTypes).toEqual([SessionPrRelationType.Reviewed]);
      expect(
        (metadata.prRefs as { prNumber: number }[]).map((ref) => ref.prNumber)
      ).toEqual([2]);
    });
  });
});

function seedFixture(): Promise<SessionPrLinkFixture> {
  return seedSessionPrLinkFixture("iss9859-merge", {
    1: "branch-1",
    2: "branch-1",
    3: "branch-2",
  });
}
