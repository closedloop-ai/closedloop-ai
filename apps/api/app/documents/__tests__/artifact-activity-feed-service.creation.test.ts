import {
  ArtifactActivityAction,
  ArtifactActivityActorType,
} from "@repo/api/src/types/artifact-activity";
import {
  ActivityFeedActorKind,
  ActivityFeedItemSource,
} from "@repo/api/src/types/artifact-activity-feed";
import { DocumentStatus } from "@repo/api/src/types/document";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  Prisma: { JsonNull: "JsonNull", DbNull: "DbNull" },
  LinkType: { PRODUCES: "PRODUCES" },
  withDb: vi.fn(),
}));

import { withDb } from "@repo/database";
import { encodeTimeIdCursor } from "@/lib/time-id-cursor";
import { artifactActivityFeedService } from "../artifact-activity-feed-service";

const ORG = "org-1";
const DOCUMENT = "document-1";
const CREATED_AT = new Date("2026-10-30T13:12:35.570Z");
const V1_AT = new Date("2026-10-30T13:12:35.613Z");
const CREATION_ID = `creation:${DOCUMENT}`;

type StoredCreation = {
  actorType: string;
  actorId: string | null;
  after: unknown;
};

type Creator = {
  firstName: string | null;
  lastName: string | null;
  email: string;
};

function mockFeed(
  artifact: {
    createdById: string | null;
    createdBy?: Creator | null;
    activityEvents: StoredCreation[];
  } | null
) {
  const artifactQuery = vi.fn(() =>
    artifact ? { createdAt: CREATED_AT, ...artifact } : null
  );
  const eventQuery = vi.fn(() => []);
  vi.mocked(withDb).mockImplementation(async (fn) =>
    fn({
      artifact: { findFirst: artifactQuery },
      artifactActivityEvent: { findMany: eventQuery },
      documentVersion: {
        findMany: () => [
          { id: "v1", version: 1, createdById: "user-1", createdAt: V1_AT },
        ],
      },
      artifactLink: { findMany: () => [] },
      commentThread: { findMany: () => [] },
    } as never)
  );
  return { artifactQuery, eventQuery };
}

beforeEach(() => {
  vi.mocked(withDb).mockReset();
});

describe("document activity creation row (PRD-799)", () => {
  it("lists the stored creation once, as the oldest row, below version 1", async () => {
    const after = { status: DocumentStatus.Draft, title: "Activity tab" };
    const { artifactQuery, eventQuery } = mockFeed({
      createdById: "user-1",
      activityEvents: [
        {
          actorType: ArtifactActivityActorType.Agent,
          actorId: "user-2",
          after,
        },
      ],
    });

    const page = await artifactActivityFeedService.listActivityFeedWithComments(
      {
        organizationId: ORG,
        artifactId: DOCUMENT,
      }
    );

    expect(page.items.map(({ id }) => id)).toEqual(["version:v1", CREATION_ID]);
    expect(page.items.at(-1)).toEqual({
      id: CREATION_ID,
      source: ActivityFeedItemSource.Event,
      action: ArtifactActivityAction.Creation,
      actor: { kind: ActivityFeedActorKind.Agent, id: "user-2" },
      before: null,
      after,
      payload: null,
      createdAt: CREATED_AT,
    });
    expect(artifactQuery.mock.calls[0]).toMatchObject([
      { where: { id: DOCUMENT, organizationId: ORG } },
    ]);
    expect(eventQuery.mock.calls[0]).toMatchObject([
      {
        where: { action: { notIn: [ArtifactActivityAction.Creation] } },
      },
    ]);
  });

  it("names the document's creator when no creation event was stored", async () => {
    mockFeed({ createdById: "user-1", activityEvents: [] });

    const page = await artifactActivityFeedService.listActivityFeedWithComments(
      {
        organizationId: ORG,
        artifactId: DOCUMENT,
      }
    );

    expect(page.items.at(-1)).toMatchObject({
      id: CREATION_ID,
      action: ArtifactActivityAction.Creation,
      actor: { kind: ActivityFeedActorKind.Human, id: "user-1" },
      after: null,
      createdAt: CREATED_AT,
    });
  });

  it("carries the creator's name, so a deactivated creator is still named", async () => {
    mockFeed({
      createdById: "user-1",
      createdBy: {
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada@example.com",
      },
      activityEvents: [
        {
          actorType: ArtifactActivityActorType.User,
          actorId: "user-1",
          after: null,
        },
      ],
    });

    const page = await artifactActivityFeedService.listActivityFeedWithComments(
      {
        organizationId: ORG,
        artifactId: DOCUMENT,
      }
    );

    expect(page.items.at(-1)?.actor).toEqual({
      kind: ActivityFeedActorKind.Human,
      id: "user-1",
      externalName: "Ada Lovelace",
    });
  });

  it("attributes a creator-less document's creation to the system", async () => {
    mockFeed({ createdById: null, activityEvents: [] });

    const page = await artifactActivityFeedService.listActivityFeedWithComments(
      {
        organizationId: ORG,
        artifactId: DOCUMENT,
      }
    );

    expect(page.items.at(-1)?.actor).toEqual({
      kind: ActivityFeedActorKind.System,
      id: null,
    });
  });

  it("lists no creation row on a page after it", async () => {
    mockFeed({ createdById: "user-1", activityEvents: [] });

    const page = await artifactActivityFeedService.listActivityFeedWithComments(
      {
        organizationId: ORG,
        artifactId: DOCUMENT,
        cursor: encodeTimeIdCursor(CREATED_AT.getTime(), CREATION_ID),
      }
    );

    expect(page.items.map(({ id }) => id)).not.toContain(CREATION_ID);
  });

  it("lists no creation row for a document outside the org", async () => {
    mockFeed(null);

    const page = await artifactActivityFeedService.listActivityFeedWithComments(
      {
        organizationId: ORG,
        artifactId: DOCUMENT,
      }
    );

    expect(page.items.map(({ id }) => id)).toEqual(["version:v1"]);
  });
});
