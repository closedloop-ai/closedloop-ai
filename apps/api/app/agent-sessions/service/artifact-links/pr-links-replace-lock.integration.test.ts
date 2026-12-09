import { LinkType } from "@repo/api/src/types/artifact";
import { BranchLifecycleBoundaryKind } from "@repo/api/src/types/branch";
import {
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
  type SessionPrLinkBranch,
  type SessionPrLinkFixture,
  seedSessionPrLinkFixture,
  sessionPrLinkMetadata,
  sessionPrLinkRow,
} from "@/__tests__/support/agent-sessions/session-pr-links.test-harness";
import { autoRollbackTransaction } from "@/__tests__/utils/db-helpers";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

describeIfDb("ISS-9859 lock: session PR-link Replace path", () => {
  it("deletes a lane-written PR link the payload stops declaring", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistSessionPrLinks(fixture, [prRef(1), prRef(2)]);
      expect(await linkedPrNumbers(fixture)).toEqual([1, 2]);

      await persistSessionPrLinks(fixture, [prRef(1)]);
      expect(await linkedPrNumbers(fixture)).toEqual([1]);
    });
  });

  it("CONTROL: deletes a link whose metadata carries an explicit branchLinked:false", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();
      await createPrLinkRow(fixture, "branch-2", false);
      expect(await linkedPrNumbers(fixture)).toEqual([2]);

      await persistSessionPrLinks(fixture, [prRef(1)]);
      expect(await linkedPrNumbers(fixture)).toEqual([1]);
    });
  });

  it("spares a branchLinked:true row, stripping only its PR identity", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();
      await createPrLinkRow(fixture, "branch-2", true);

      await persistSessionPrLinks(fixture, [prRef(1)]);

      const row = await sessionPrLinkRow(fixture, "branch-2");
      expect(row.metadata).toMatchObject({
        branchLinked: true,
        linkKind: SessionArtifactLinkKind.SessionBranch,
      });
      expect(await linkedPrNumbers(fixture)).toEqual([1]);
    });
  });

  it("builds link-level relationTypes from the INCOMING payload alone", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistSessionPrLinks(fixture, [
        prRef(1, SessionPrRelationType.Created),
      ]);
      expect(await sessionPrLinkMetadata(fixture, "branch-1")).toMatchObject({
        relationTypes: [SessionPrRelationType.Created],
      });

      await persistSessionPrLinks(fixture, [
        prRef(1, SessionPrRelationType.Reviewed),
      ]);
      expect(await sessionPrLinkMetadata(fixture, "branch-1")).toMatchObject({
        relationTypes: [SessionPrRelationType.Reviewed],
      });
    });
  });

  it("discards stored branchLifecycleEvents on a link that is not branchLinked", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistSessionPrLinks(fixture, [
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
      ]);
      expect(await sessionPrLinkMetadata(fixture, "branch-1")).toMatchObject({
        branchLifecycleEvents: [
          expect.objectContaining({
            kind: BranchLifecycleBoundaryKind.PrRaised,
          }),
        ],
      });

      await persistSessionPrLinks(fixture, [prRef(1)]);
      expect(
        await sessionPrLinkMetadata(fixture, "branch-1")
      ).not.toHaveProperty("branchLifecycleEvents");
    });
  });
});

function seedFixture(): Promise<SessionPrLinkFixture> {
  return seedSessionPrLinkFixture("iss9859-lock", {
    1: "branch-1",
    2: "branch-2",
  });
}

function createPrLinkRow(
  fixture: SessionPrLinkFixture,
  branch: SessionPrLinkBranch,
  branchLinked: boolean
): Promise<unknown> {
  const linkKinds = branchLinked
    ? [SessionArtifactLinkKind.SessionBranch, SessionArtifactLinkKind.SessionPr]
    : [SessionArtifactLinkKind.SessionPr];
  return withDb((db) =>
    db.artifactLink.create({
      data: {
        organizationId: fixture.organizationId,
        sourceId: fixture.sessionArtifactId,
        targetId: fixture.branchArtifactIds[branch],
        linkType: LinkType.RelatesTo,
        metadata: {
          linkKind: SessionArtifactLinkKind.SessionPr,
          linkKinds,
          branchLinked,
          relationTypes: [SessionPrRelationType.Created],
          prRefs: [
            {
              repositoryFullName: SESSION_PR_LINK_REPO,
              prNumber: 2,
              relationTypes: [SessionPrRelationType.Created],
            },
          ],
        },
      },
      select: { id: true },
    })
  );
}
