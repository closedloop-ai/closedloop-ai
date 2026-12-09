import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  LEGACY_NOTIFICATION_TYPES,
  NotificationType,
} from "@repo/api/src/types/notification";
import { describe, expect, it } from "vitest";
import { notificationPredicate } from "./query";

const SCOPE = {
  organizationId: "00000000-0000-4000-8000-000000000001",
  userId: "00000000-0000-4000-8000-000000000002",
};
const AUTHOR_A = "00000000-0000-4000-8000-0000000000a1";
const AUTHOR_B = "00000000-0000-4000-8000-0000000000b2";

describe("notificationPredicate facets", () => {
  it("matches any of a facet's values, binding each one", () => {
    const predicate = notificationPredicate(SCOPE, {
      type: [NotificationType.Mention, NotificationType.ThreadReply],
    });

    expect(predicate.sql).toContain(
      'n.type IN (?::"NotificationType",?::"NotificationType")'
    );
    expect(predicate.values).toEqual(
      expect.arrayContaining([
        NotificationType.Mention,
        NotificationType.ThreadReply,
      ])
    );
  });

  it("narrows by every facet at once, so facets stack with AND", () => {
    const predicate = notificationPredicate(SCOPE, {
      type: [NotificationType.Mention],
      artifactType: [ArtifactType.Branch, ArtifactType.Session],
      projectId: [AUTHOR_A],
      bookmarked: true,
    });

    expect(predicate.sql).toContain("n.type IN (");
    expect(predicate.sql).toContain("n.artifact_type IN (");
    expect(predicate.sql).toContain("n.project_id IN (");
    expect(predicate.sql).toContain("n.bookmarked_at IS NOT NULL");
    expect(predicate.values).toEqual(
      expect.arrayContaining([
        ArtifactType.Branch,
        ArtifactType.Session,
        AUTHOR_A,
      ])
    );
  });

  it("matches a notification from any of several authors", () => {
    const predicate = notificationPredicate(SCOPE, {
      from: [AUTHOR_A, AUTHOR_B],
    });

    expect(predicate.sql).toContain("n.actor_id IN (");
    expect(predicate.sql).toContain("c.author_id IN (");
    expect(
      predicate.values.filter(
        (value) => value === AUTHOR_A || value === AUTHOR_B
      )
    ).toHaveLength(4);
  });

  it("limits unversioned readers to their understood event types", () => {
    const predicate = notificationPredicate(SCOPE, {});

    expect(predicate.values).toEqual(
      expect.arrayContaining([...LEGACY_NOTIFICATION_TYPES])
    );
    expect(predicate.values).not.toContain(
      NotificationType.IntegrationSyncFailure
    );
    expect(predicate.sql).not.toContain("n.actor_id");
  });
});
