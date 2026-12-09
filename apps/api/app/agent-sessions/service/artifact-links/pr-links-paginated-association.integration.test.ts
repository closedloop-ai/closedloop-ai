import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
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
} from "@/__tests__/support/agent-sessions/session-pr-links.test-harness";
import { autoRollbackTransaction } from "@/__tests__/utils/db-helpers";
import { branchAggregateFromPrRef } from "./pull-request-branch-association";
import { sessionPullRequestDetailKey } from "./pull-request-details";
import { SessionPrLinkWriteMode } from "./session-pr-link-merge";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

describeIfDb(
  "ISS-9859: paginated PR links with a branch association (real Postgres)",
  () => {
    it("prose twin on page 0, strong ref on a later page: the link matches whole delivery", () => {
      return autoRollbackTransaction(async () => {
        const paged = await seedFixture("iss9859-assoc-prose-first", 2);
        await persistSessionPrLinks(
          paged,
          [proseTwin(2)],
          SessionPrLinkWriteMode.Replace
        );
        await persistSessionPrLinks(
          paged,
          [prRef(2, SessionPrRelationType.Created)],
          SessionPrLinkWriteMode.Merge
        );

        const whole = await seedFixture("iss9859-assoc-prose-first-whole", 2);
        await persistSessionPrLinks(whole, [
          prRef(2, SessionPrRelationType.Created),
        ]);

        const pagedLink = await identityFields(paged);
        expect(pagedLink).toEqual(await identityFields(whole));
        expect(pagedLink.relationTypes).toEqual([
          SessionPrRelationType.Created,
        ]);
      });
    });

    it("strong ref on page 0, prose twin on a later page: the link matches whole delivery", () => {
      return autoRollbackTransaction(async () => {
        const paged = await seedFixture("iss9859-assoc-strong-first", 1);
        await persistSessionPrLinks(
          paged,
          [prRef(1, SessionPrRelationType.Created)],
          SessionPrLinkWriteMode.Replace
        );
        await persistSessionPrLinks(
          paged,
          [proseTwin(1)],
          SessionPrLinkWriteMode.Merge
        );

        const whole = await seedFixture("iss9859-assoc-strong-first-whole", 1);
        await persistSessionPrLinks(whole, [
          prRef(1, SessionPrRelationType.Created),
        ]);

        const pagedLink = await identityFields(paged);
        expect(pagedLink).toEqual(await identityFields(whole));
        expect(pagedLink.relationTypes).toEqual([
          SessionPrRelationType.Created,
        ]);
      });
    });

    it("an empty strong-ref page deletes no link", () => {
      return autoRollbackTransaction(async () => {
        const fixture = await seedSessionPrLinkFixture("iss9859-empty-page", {
          1: "branch-1",
          2: "branch-1",
          3: "branch-2",
        });
        await persistSessionPrLinks(
          fixture,
          [prRef(1), prRef(2), prRef(3)],
          SessionPrLinkWriteMode.Replace
        );

        await persistSessionPrLinks(fixture, [], SessionPrLinkWriteMode.Merge);

        expect(await linkedPrNumbers(fixture)).toEqual([1, 2, 3]);
      });
    });

    it("COUNTERFACTUAL: the same empty page under Replace retracts every link", () => {
      return autoRollbackTransaction(async () => {
        const fixture = await seedSessionPrLinkFixture(
          "iss9859-empty-replace",
          {
            1: "branch-1",
            2: "branch-1",
            3: "branch-2",
          }
        );
        await persistSessionPrLinks(
          fixture,
          [prRef(1), prRef(2), prRef(3)],
          SessionPrLinkWriteMode.Replace
        );

        await persistSessionPrLinks(
          fixture,
          [],
          SessionPrLinkWriteMode.Replace
        );

        expect(await linkedPrNumbers(fixture)).toEqual([]);
      });
    });
  }
);

async function seedFixture(
  label: string,
  prNumber: number
): Promise<SessionPrLinkFixture> {
  const fixture = await seedSessionPrLinkFixture(label, {
    [prNumber]: "branch-1",
  });
  const key = sessionPullRequestDetailKey(SESSION_PR_LINK_REPO, prNumber);
  const detail = fixture.detailMap.get(key);
  if (!detail) {
    throw new Error(`fixture has no detail for PR ${prNumber}`);
  }
  const detailMap = new Map(fixture.detailMap);
  detailMap.set(key, {
    ...detail,
    branchAssociation: branchAggregateFromPrRef(
      {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: SESSION_PR_LINK_REPO,
        prNumber,
        branchName: `feat/pr-${prNumber}`,
        method: ArtifactRefMethod.PrCreateOutput,
        relation: ArtifactRefRelation.Created,
        observedAt: "2026-05-20T17:01:00.000Z",
      },
      SESSION_PR_LINK_REPO
    ),
  });
  return { ...fixture, detailMap };
}

function proseTwin(prNumber: number) {
  return {
    ...prRef(prNumber, SessionPrRelationType.Referenced),
    method: ArtifactRefMethod.PrMentionInProse,
  };
}

async function identityFields(fixture: SessionPrLinkFixture) {
  const metadata = await sessionPrLinkMetadata(fixture, "branch-1");
  return {
    linkKind: metadata.linkKind,
    relationTypes: metadata.relationTypes,
    prRefs: metadata.prRefs,
  };
}
