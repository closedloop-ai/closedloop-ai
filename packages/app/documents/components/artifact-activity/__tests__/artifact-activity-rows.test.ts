import {
  ActivityFeedActorKind,
  ActivityFeedItemSource,
  type ArtifactActivityFeedItem,
} from "@repo/api/src/types/artifact-activity-feed";
import { CommentSurface } from "@repo/api/src/types/comment";
import { describe, expect, it } from "vitest";
import {
  type ActivityTimelineRow,
  ActivityTimelineRowKind,
} from "../activity-timeline";
import {
  type ArtifactCommentAddress,
  toArtifactActivityRows,
} from "../artifact-activity-rows";

const href = ({ surface, threadId }: ArtifactCommentAddress) =>
  `/sessions/s-1?tab=${surface ?? "none"}&comment=${threadId}`;

function event(id: string, iso: string): ArtifactActivityFeedItem {
  return {
    action: "updated",
    actor: { id: "u-1", kind: ActivityFeedActorKind.Human },
    after: null,
    before: null,
    createdAt: new Date(iso),
    id: `event:${id}`,
    payload: null,
    source: ActivityFeedItemSource.Event,
  };
}

function comment(
  id: string,
  iso: string,
  payload: ArtifactActivityFeedItem["payload"] = { threadId: id }
): ArtifactActivityFeedItem {
  return {
    action: null,
    actor: { id: "u-2", kind: ActivityFeedActorKind.Human },
    after: null,
    before: null,
    createdAt: new Date(iso),
    id: `comment:${id}`,
    payload,
    source: ActivityFeedItemSource.Comment,
  };
}

function kinds(rows: readonly ActivityTimelineRow[]): string[] {
  return rows.map((row) => row.kind);
}

describe("toArtifactActivityRows", () => {
  it("keeps the API's order and maps each source to its row kind", () => {
    const rows = toArtifactActivityRows({
      buildCommentHref: href,
      events: [
        comment("c-1", "2026-10-03T00:00:00.000Z"),
        event("e-1", "2026-10-02T00:00:00.000Z"),
      ],
    });

    expect(kinds(rows)).toEqual([
      ActivityTimelineRowKind.Comment,
      ActivityTimelineRowKind.Activity,
    ]);
  });

  it("points a comment row at the thread the payload names", () => {
    const rows = toArtifactActivityRows({
      buildCommentHref: href,
      events: [comment("c-9", "2026-10-02T00:00:00.000Z")],
    });

    expect(rows).toEqual([
      {
        authorId: "u-2",
        authorKind: ActivityFeedActorKind.Human,
        createdAt: new Date("2026-10-02T00:00:00.000Z"),
        href: "/sessions/s-1?tab=none&comment=c-9",
        id: "comment:c-9",
        kind: ActivityTimelineRowKind.Comment,
      },
    ]);
  });

  it.each([
    ["a missing payload", null],
    ["a payload with no threadId", { status: "OPEN" }],
    ["a non-string threadId", { threadId: 7 }],
    ["an empty threadId", { threadId: "" }],
  ])("keeps a comment with %s as an activity row", (_label, payload) => {
    const rows = toArtifactActivityRows({
      buildCommentHref: href,
      events: [comment("c-1", "2026-10-02T00:00:00.000Z", payload)],
    });

    expect(kinds(rows)).toEqual([ActivityTimelineRowKind.Activity]);
  });

  it("carries an unattributed comment without inventing an author", () => {
    const unattributed: ArtifactActivityFeedItem = {
      ...comment("c-1", "2026-10-02T00:00:00.000Z"),
      actor: { id: null, kind: ActivityFeedActorKind.Human },
    };

    const rows = toArtifactActivityRows({
      buildCommentHref: href,
      events: [unattributed],
    });

    const row = rows[0];
    expect(row?.kind).toBe(ActivityTimelineRowKind.Comment);
    expect(row?.kind === ActivityTimelineRowKind.Comment && row.authorId).toBe(
      ""
    );
  });

  it("carries an external author's kind and name to the comment row", () => {
    const bot: ArtifactActivityFeedItem = {
      ...comment("c-1", "2026-10-02T00:00:00.000Z"),
      actor: {
        externalName: "vercel[bot]",
        id: "shadow-1",
        kind: ActivityFeedActorKind.Agent,
      },
    };

    const [row] = toArtifactActivityRows({
      buildCommentHref: href,
      events: [bot],
    });

    expect(row).toMatchObject({
      authorExternalName: "vercel[bot]",
      authorId: "shadow-1",
      authorKind: ActivityFeedActorKind.Agent,
      kind: ActivityTimelineRowKind.Comment,
    });
  });

  it("maps an empty page to no rows", () => {
    expect(
      toArtifactActivityRows({ buildCommentHref: href, events: [] })
    ).toEqual([]);
  });

  it("hands the host the surface the feed stated", () => {
    const rows = toArtifactActivityRows({
      buildCommentHref: href,
      events: [
        comment("c-1", "2026-10-02T00:00:00.000Z", {
          surface: CommentSurface.BranchTimeline,
          threadId: "c-1",
        }),
      ],
    });

    const row = rows[0];
    expect(row?.kind === ActivityTimelineRowKind.Comment && row.href).toBe(
      `/sessions/s-1?tab=${CommentSurface.BranchTimeline}&comment=c-1`
    );
  });

  it.each([
    ["no surface key", { threadId: "c-1" }],
    ["an unknown surface", { surface: "branch_future", threadId: "c-1" }],
    ["a non-string surface", { surface: 7, threadId: "c-1" }],
  ])("states no surface for %s", (_label, payload) => {
    const rows = toArtifactActivityRows({
      buildCommentHref: href,
      events: [comment("c-1", "2026-10-02T00:00:00.000Z", payload)],
    });

    const row = rows[0];
    expect(row?.kind === ActivityTimelineRowKind.Comment && row.href).toBe(
      "/sessions/s-1?tab=none&comment=c-1"
    );
  });
});
