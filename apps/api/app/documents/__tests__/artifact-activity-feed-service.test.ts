import {
  ActivityFeedActorKind,
  ActivityFeedItemSource,
} from "@repo/api/src/types/artifact-activity-feed";
import {
  ArtifactFieldEditField,
  buildArtifactFieldEditSnapshots,
} from "@repo/api/src/types/artifact-field-edit-receipt";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

vi.mock("@repo/database", () => {
  const withDbFn = vi.fn();
  return {
    Prisma: { JsonNull: "JsonNull", DbNull: "DbNull" },
    LinkType: {
      PRODUCES: "PRODUCES",
      BLOCKS: "BLOCKS",
      RELATES_TO: "RELATES_TO",
    },
    withDb: Object.assign(withDbFn, { tx: vi.fn() }),
  };
});

import { withDb } from "@repo/database";
import { artifactActivityFeedService } from "../artifact-activity-feed-service";

const mockWithDb = withDb as unknown as Mock;

const ORG = "org-1";
const ARTIFACT = "artifact-1";

type SourceRows = {
  artifact?: unknown;
  events?: unknown[];
  versions?: unknown[];
  links?: unknown[];
};

type CapturedWheres = {
  artifact?: Record<string, unknown>;
  events?: Record<string, unknown>;
  versions?: Record<string, unknown>;
  links?: Record<string, unknown>;
  comments?: Record<string, unknown>;
};

function mockSources(rows: SourceRows): CapturedWheres {
  const captured: CapturedWheres = {};
  const client = {
    artifact: {
      findFirst: vi.fn((args: { where: Record<string, unknown> }) => {
        captured.artifact = args.where;
        return Promise.resolve(rows.artifact ?? null);
      }),
    },
    artifactActivityEvent: {
      findMany: vi.fn((args: { where: Record<string, unknown> }) => {
        captured.events = args.where;
        return Promise.resolve(rows.events ?? []);
      }),
    },
    documentVersion: {
      findMany: vi.fn((args: { where: Record<string, unknown> }) => {
        captured.versions = args.where;
        return Promise.resolve(rows.versions ?? []);
      }),
    },
    artifactLink: {
      findMany: vi.fn((args: { where: Record<string, unknown> }) => {
        captured.links = args.where;
        return Promise.resolve(rows.links ?? []);
      }),
    },
    commentThread: {
      findMany: vi.fn((args: { where: Record<string, unknown> }) => {
        captured.comments = args.where;
        return Promise.resolve([]);
      }),
    },
  };
  mockWithDb.mockImplementation((fn: (db: unknown) => unknown) => fn(client));
  return captured;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockWithDb.mockReset();
});

describe("artifactActivityFeedService.listActivityFeedWithComments", () => {
  it("preserves canonical redacted names and legacy raw-name receipts exactly", async () => {
    const canonical = buildArtifactFieldEditSnapshots({
      field: ArtifactFieldEditField.Name,
      before: "Private old name",
      after: "Private new name",
    });
    const createdAt = new Date("2026-10-19T12:00:00.000Z");
    mockSources({
      events: [
        {
          id: "canonical-name",
          actorType: "user",
          actorId: "u1",
          action: "field_change",
          ...canonical,
          createdAt,
        },
        {
          id: "legacy-name",
          actorType: "user",
          actorId: "u1",
          action: "field_change",
          before: { field: ArtifactFieldEditField.Name, value: "Legacy old" },
          after: { field: ArtifactFieldEditField.Name, value: "Legacy new" },
          createdAt: new Date(createdAt.getTime() - 1),
        },
      ],
    });

    const page = await artifactActivityFeedService.listActivityFeedWithComments(
      {
        organizationId: ORG,
        artifactId: ARTIFACT,
      }
    );

    expect(page.items.map(({ before, after }) => ({ before, after }))).toEqual([
      canonical,
      {
        before: { field: ArtifactFieldEditField.Name, value: "Legacy old" },
        after: { field: ArtifactFieldEditField.Name, value: "Legacy new" },
      },
    ]);
  });
  it("merges every source newest-first with normalized actors", async () => {
    mockSources({
      events: [
        {
          id: "e1",
          organizationId: ORG,
          artifactId: ARTIFACT,
          actorType: "agent",
          actorId: "key-1",
          action: "status_change",
          before: "DRAFT",
          after: "IN_REVIEW",
          createdAt: new Date("2026-07-22T05:00:00.000Z"),
        },
      ],
      versions: [
        {
          id: "v1",
          version: 2,
          createdById: "user-9",
          createdAt: new Date("2026-07-22T04:00:00.000Z"),
        },
      ],
      links: [
        {
          id: "l1",
          sourceId: ARTIFACT,
          targetId: "other-artifact",
          createdAt: new Date("2026-07-22T03:00:00.000Z"),
        },
      ],
    });

    const result =
      await artifactActivityFeedService.listActivityFeedWithComments({
        organizationId: ORG,
        artifactId: ARTIFACT,
        limit: 50,
      });

    expect(result.items.map((i) => i.source)).toEqual([
      ActivityFeedItemSource.Event,
      ActivityFeedItemSource.VersionCreated,
      ActivityFeedItemSource.Derivation,
    ]);
    expect(result.nextCursor).toBeNull();

    const byId = Object.fromEntries(result.items.map((i) => [i.source, i]));
    expect(byId[ActivityFeedItemSource.Event].actor).toEqual({
      kind: ActivityFeedActorKind.Agent,
      id: "key-1",
    });
    expect(byId[ActivityFeedItemSource.VersionCreated].actor).toEqual({
      kind: ActivityFeedActorKind.Human,
      id: "user-9",
    });
    expect(byId[ActivityFeedItemSource.Derivation].actor.kind).toBe(
      ActivityFeedActorKind.System
    );

    expect(byId[ActivityFeedItemSource.Derivation].payload).toEqual({
      direction: "produced",
      relatedArtifactId: "other-artifact",
    });
  });

  it("ORG-SCOPE: every source query filters on organizationId (no leak)", async () => {
    const captured = mockSources({});
    await artifactActivityFeedService.listActivityFeedWithComments({
      organizationId: ORG,
      artifactId: ARTIFACT,
    });

    expect(captured.artifact?.organizationId).toBe(ORG);
    expect(captured.events?.organizationId).toBe(ORG);
    expect(captured.links?.organizationId).toBe(ORG);
    expect(captured.comments?.organizationId).toBe(ORG);
    expect(captured.versions?.documentDetail).toEqual({
      artifact: { organizationId: ORG },
    });
  });

  it("paginates: trims the lookahead and emits an opaque nextCursor", async () => {
    mockSources({
      events: [
        {
          id: "e1",
          actorType: "user",
          actorId: "u1",
          action: "status_change",
          before: null,
          after: null,
          createdAt: new Date("2026-07-22T05:00:00.000Z"),
        },
        {
          id: "e2",
          actorType: "user",
          actorId: "u1",
          action: "field_change",
          before: null,
          after: null,
          createdAt: new Date("2026-07-22T04:00:00.000Z"),
        },
        {
          id: "e3",
          actorType: "user",
          actorId: "u1",
          action: "field_change",
          before: null,
          after: null,
          createdAt: new Date("2026-07-22T03:00:00.000Z"),
        },
      ],
    });

    const page1 =
      await artifactActivityFeedService.listActivityFeedWithComments({
        organizationId: ORG,
        artifactId: ARTIFACT,
        limit: 2,
      });

    expect(page1.items.map((i) => i.id)).toEqual(["event:e1", "event:e2"]);
    expect(page1.nextCursor).not.toBeNull();
    const decoded = Buffer.from(
      page1.nextCursor as string,
      "base64url"
    ).toString("utf8");
    expect(decoded).toBe(
      `${new Date("2026-07-22T04:00:00.000Z").getTime()}:event:e2`
    );
  });

  it("second page skips the cursor row using the encoded keyset", async () => {
    const captured = mockSources({
      events: [
        {
          id: "e3",
          actorType: "user",
          actorId: "u1",
          action: "field_change",
          before: null,
          after: null,
          createdAt: new Date("2026-07-22T03:00:00.000Z"),
        },
      ],
    });

    const cursorTime = new Date("2026-07-22T04:00:00.000Z");
    const cursor = Buffer.from(
      `${cursorTime.getTime()}:event:e2`,
      "utf8"
    ).toString("base64url");

    const page2 =
      await artifactActivityFeedService.listActivityFeedWithComments({
        organizationId: ORG,
        artifactId: ARTIFACT,
        cursor,
        limit: 2,
      });

    expect(page2.items.map((i) => i.id)).toEqual(["event:e3"]);
    expect(page2.nextCursor).toBeNull();
    expect(captured.events?.createdAt).toBeUndefined();
    expect(captured.events?.AND).toEqual([
      {
        OR: [
          { createdAt: { lt: cursorTime } },
          { createdAt: cursorTime, id: { lt: "e2" } },
        ],
      },
    ]);
  });

  it("KEYSET TIE: paginates past >limit rows sharing the cursor timestamp", async () => {
    const tiedTime = new Date("2026-07-22T04:00:00.000Z");
    mockSources({
      events: ["e5", "e4", "e3"].map((id) => ({
        id,
        actorType: "user",
        actorId: "u1",
        action: "field_change",
        before: null,
        after: null,
        createdAt: tiedTime,
      })),
    });

    const page1 =
      await artifactActivityFeedService.listActivityFeedWithComments({
        organizationId: ORG,
        artifactId: ARTIFACT,
        limit: 2,
      });
    expect(page1.items.map((i) => i.id)).toEqual(["event:e5", "event:e4"]);
    expect(page1.nextCursor).not.toBeNull();

    const captured = mockSources({
      events: [
        {
          id: "e3",
          actorType: "user",
          actorId: "u1",
          action: "field_change",
          before: null,
          after: null,
          createdAt: tiedTime,
        },
      ],
    });
    const page2 =
      await artifactActivityFeedService.listActivityFeedWithComments({
        organizationId: ORG,
        artifactId: ARTIFACT,
        cursor: page1.nextCursor,
        limit: 2,
      });
    expect(page2.items.map((i) => i.id)).toEqual(["event:e3"]);
    expect(captured.events?.AND).toEqual([
      {
        OR: [
          { createdAt: { lt: tiedTime } },
          { createdAt: tiedTime, id: { lt: "e4" } },
        ],
      },
    ]);
  });

  it("KEYSET cross-source: a different source contributes all its boundary rows or none by prefix", async () => {
    const boundary = new Date("2026-07-22T04:00:00.000Z");
    const captured = mockSources({});
    const cursor = Buffer.from(
      `${boundary.getTime()}:event:e-9`,
      "utf8"
    ).toString("base64url");

    await artifactActivityFeedService.listActivityFeedWithComments({
      organizationId: ORG,
      artifactId: ARTIFACT,
      cursor,
      limit: 5,
    });

    expect(captured.links?.AND).toEqual([
      { OR: [{ createdAt: { lt: boundary } }, { createdAt: boundary }] },
    ]);
    expect(captured.versions?.AND).toEqual([{ createdAt: { lt: boundary } }]);
    expect(captured.events?.AND).toEqual([
      {
        OR: [
          { createdAt: { lt: boundary } },
          { createdAt: boundary, id: { lt: "e-9" } },
        ],
      },
    ]);
  });

  it("unwraps the Prisma.JsonNull sentinel on an event's before/after", async () => {
    mockSources({
      events: [
        {
          id: "e1",
          actorType: "user",
          actorId: "u1",
          action: "assignment",
          before: "JsonNull",
          after: "JsonNull",
          createdAt: new Date("2026-07-22T05:00:00.000Z"),
        },
      ],
    });

    const result =
      await artifactActivityFeedService.listActivityFeedWithComments({
        organizationId: ORG,
        artifactId: ARTIFACT,
      });

    expect(result.items[0].before).toBeNull();
    expect(result.items[0].after).toBeNull();
  });

  it("returns an empty page (no error) when nothing exists", async () => {
    mockSources({});
    const result =
      await artifactActivityFeedService.listActivityFeedWithComments({
        organizationId: ORG,
        artifactId: ARTIFACT,
      });
    expect(result.items).toEqual([]);
    expect(result.nextCursor).toBeNull();
  });

  it("rejects a missing organizationId before touching the DB", async () => {
    mockSources({});
    await expect(
      artifactActivityFeedService.listActivityFeedWithComments({
        organizationId: "",
        artifactId: ARTIFACT,
      })
    ).rejects.toThrow();
    expect(mockWithDb).not.toHaveBeenCalled();
  });

  it("treats a cursor beyond Date range as malformed (ISS-9173 S1)", async () => {
    const captured = mockSources({
      events: [
        {
          id: "e1",
          actorType: "user",
          actorId: "u1",
          action: "field_change",
          before: null,
          after: null,
          createdAt: new Date("2026-07-22T05:00:00.000Z"),
        },
      ],
    });

    const badCursor = Buffer.from("9000000000000000:event:e0", "utf8").toString(
      "base64url"
    );

    const result =
      await artifactActivityFeedService.listActivityFeedWithComments({
        organizationId: ORG,
        artifactId: ARTIFACT,
        cursor: badCursor,
      });

    expect(result.items).toHaveLength(1);
    expect(captured.events?.createdAt).toBeUndefined();
    expect(captured.events?.OR).toBeUndefined();
  });

  it("treats a cursor beyond MAX_SAFE_INTEGER as malformed (ISS-9173 S1)", async () => {
    mockSources({ events: [] });

    const badCursor = Buffer.from(
      "10000000000000000:event:e0",
      "utf8"
    ).toString("base64url");

    const result =
      await artifactActivityFeedService.listActivityFeedWithComments({
        organizationId: ORG,
        artifactId: ARTIFACT,
        cursor: badCursor,
      });

    expect(result.items).toHaveLength(0);
  });

  it("accepts a cursor at the exact Date boundary (ISS-9173 S1)", async () => {
    const captured = mockSources({ events: [] });

    const boundaryCursor = Buffer.from(
      "8640000000000000:event:e0",
      "utf8"
    ).toString("base64url");

    await artifactActivityFeedService.listActivityFeedWithComments({
      organizationId: ORG,
      artifactId: ARTIFACT,
      cursor: boundaryCursor,
    });

    expect(captured.events?.AND).toBeDefined();
  });
});
