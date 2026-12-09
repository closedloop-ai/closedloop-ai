import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  extractBodyMentions,
  extractCommentMentions,
  extractLiveblocksBodyMentions,
  MENTION_RANGES_DROPPED_LOG_EVENT,
  MentionRangeDropReason,
  type MentionRangeMember,
  resolveMentionRanges,
  textBody,
} from "../mention-body";

describe("textBody", () => {
  it("wraps text in a single paragraph doc with a text node", () => {
    expect(textBody("hello world")).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "hello world" }],
        },
      ],
    });
  });

  it("emits an empty paragraph (no text node) for empty text", () => {
    expect(textBody("")).toEqual({
      type: "doc",
      content: [{ type: "paragraph", content: [] }],
    });
  });

  it("omits the mentions key when no mentions are supplied", () => {
    expect(textBody("hi")).not.toHaveProperty("mentions");
  });

  it("omits the mentions key when an empty mentions array is supplied", () => {
    const body = textBody("hi", []);
    expect(body).not.toHaveProperty("mentions");
  });

  it("persists a non-empty mentions list as a sibling doc key", () => {
    const body = textBody("hey @a @b", ["user_a", "user_b"]);
    expect(body).toMatchObject({
      type: "doc",
      mentions: ["user_a", "user_b"],
    });
  });

  it("copies the mentions array so later caller mutation does not leak in", () => {
    const mentions = ["user_a"];
    const body = textBody("hi", mentions) as { mentions: string[] };
    mentions.push("user_b");
    expect(body.mentions).toEqual(["user_a"]);
  });

  it("serializes with no ranges exactly as the ISS-11749 migration and vibe seed shape", () => {
    const expected =
      '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hey @Ada"}]}],"mentions":["u-ada"]}';
    expect(JSON.stringify(textBody("hey @Ada", ["u-ada"]))).toBe(expected);
    expect(JSON.stringify(textBody("hey @Ada", ["u-ada"], []))).toBe(expected);
    expect(JSON.stringify(textBody(""))).toBe(
      '{"type":"doc","content":[{"type":"paragraph","content":[]}]}'
    );
  });

  it("places each ranged mention as a node between text nodes (PLN-2257 T-2.1)", () => {
    const text = "👋 @Ada and @Bo";
    expect(
      textBody(
        text,
        ["u-ada", "u-bo"],
        [
          { userId: "u-ada", start: 3, end: 7 },
          { userId: "u-bo", start: 12, end: 15 },
        ]
      )
    ).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "👋 " },
            { type: "mention", attrs: { id: "u-ada", label: "Ada" } },
            { type: "text", text: " and " },
            { type: "mention", attrs: { id: "u-bo", label: "Bo" } },
          ],
        },
      ],
      mentions: ["u-ada", "u-bo"],
    });
  });

  it("writes no empty text node between adjacent mentions or at the edges", () => {
    expect(
      textBody(
        "@A@B",
        ["u-a", "u-b"],
        [
          { userId: "u-a", start: 0, end: 2 },
          { userId: "u-b", start: 2, end: 4 },
        ]
      ).content
    ).toEqual([
      {
        type: "paragraph",
        content: [
          { type: "mention", attrs: { id: "u-a", label: "A" } },
          { type: "mention", attrs: { id: "u-b", label: "B" } },
        ],
      },
    ]);
  });
});

describe("extractBodyMentions", () => {
  it("returns the persisted mentions written by textBody (round-trip)", () => {
    const body = textBody("hey @a @b", ["user_a", "user_b"]);
    expect(extractBodyMentions(body)).toEqual(["user_a", "user_b"]);
  });

  it("returns an empty array for a body with no mentions key", () => {
    expect(extractBodyMentions(textBody("plain"))).toEqual([]);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "not-an-object"],
    ["a number", 42],
  ])("returns an empty array when body is %s", (_label, value) => {
    expect(extractBodyMentions(value)).toEqual([]);
  });

  it("returns an empty array when mentions is not an array", () => {
    expect(extractBodyMentions({ mentions: "user_a" })).toEqual([]);
    expect(extractBodyMentions({ mentions: { 0: "user_a" } })).toEqual([]);
  });

  it("drops non-string and empty-string entries", () => {
    expect(
      extractBodyMentions({
        mentions: ["user_a", "", 123, null, undefined, "user_b"],
      })
    ).toEqual(["user_a", "user_b"]);
  });

  it("returns an empty array for an empty mentions array", () => {
    expect(extractBodyMentions({ mentions: [] })).toEqual([]);
  });
});

describe("extractLiveblocksBodyMentions (PLN-2187 T-2.1)", () => {
  it("collects each mentioned user once, in order, across paragraphs", () => {
    const body = {
      version: 1,
      content: [
        {
          type: "paragraph",
          children: [
            { type: "mention", kind: "user", id: "bob" },
            { text: " and " },
            { type: "mention", kind: "user", id: "alice" },
          ],
        },
        {
          type: "paragraph",
          children: [
            { type: "mention", kind: "user", id: "bob" },
            { type: "mention", kind: "user", id: "erin" },
          ],
        },
      ],
    };

    expect(extractLiveblocksBodyMentions(body)).toEqual([
      "bob",
      "alice",
      "erin",
    ]);
  });

  it("reads a mention without a kind as a user's and skips a group mention", () => {
    const body = {
      version: 1,
      content: [
        {
          type: "paragraph",
          children: [
            { type: "mention", id: "carol" },
            { type: "mention", kind: "group", id: "engineering" },
          ],
        },
      ],
    };

    expect(extractLiveblocksBodyMentions(body)).toEqual(["carol"]);
  });

  it.each([
    ["a missing body", null],
    ["a native body", { type: "doc", content: [], mentions: ["dave"] }],
    ["a block without children", { version: 1, content: [{ type: "x" }] }],
  ])("returns no mentions for %s", (_label, body) => {
    expect(extractLiveblocksBodyMentions(body)).toEqual([]);
  });
});

describe("extractCommentMentions", () => {
  const liveblocksBody = {
    version: 1,
    content: [
      { type: "paragraph", children: [{ type: "mention", id: "frank" }] },
    ],
  };
  const nativeBody = textBody("hi", ["grace"]);

  it("reads a LIVEBLOCKS_V1 body as Liveblocks and any other format as native", () => {
    expect(
      extractCommentMentions(liveblocksBody, CommentBodyFormat.LiveblocksV1)
    ).toEqual(["frank"]);
    expect(
      extractCommentMentions(nativeBody, CommentBodyFormat.LiveblocksV1)
    ).toEqual([]);
    expect(
      extractCommentMentions(nativeBody, CommentBodyFormat.RichV1)
    ).toEqual(["grace"]);
    expect(
      extractCommentMentions(liveblocksBody, CommentBodyFormat.RichV1)
    ).toEqual([]);
  });
});

describe("resolveMentionRanges (PLN-2257 T-2.2)", () => {
  const ada: MentionRangeMember = {
    id: "u-ada",
    firstName: "Ada",
    lastName: "Lovelace",
    email: "ada@example.com",
  };
  const bo: MentionRangeMember = {
    id: "u-bo",
    firstName: "Bo",
    lastName: null,
    email: "bo@example.com",
  };
  const otherAda: MentionRangeMember = { ...ada, id: "u-ada-2" };
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it("keeps valid client ranges, sorted by start, and logs nothing", () => {
    const body = "👋 @Ada and @Bo";
    expect(
      resolveMentionRanges({
        body,
        mentions: ["u-ada", "u-bo"],
        ranges: [
          { userId: "u-bo", start: 12, end: 15 },
          { userId: "u-ada", start: 3, end: 7 },
        ],
        members: [],
      })
    ).toEqual([
      { userId: "u-ada", start: 3, end: 7 },
      { userId: "u-bo", start: 12, end: 15 },
    ]);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    {
      reason: MentionRangeDropReason.OutOfBounds,
      ranges: [
        { userId: "u-ada", start: 3, end: 99 },
        { userId: "u-ada", start: -1, end: 2 },
        { userId: "u-ada", start: 3, end: 4 },
      ],
      kept: [],
    },
    {
      reason: MentionRangeDropReason.NoAt,
      ranges: [{ userId: "u-ada", start: 4, end: 7 }],
      kept: [],
    },
    {
      reason: MentionRangeDropReason.Overlap,
      ranges: [
        { userId: "u-bo", start: 3, end: 5 },
        { userId: "u-ada", start: 3, end: 7 },
      ],
      kept: [{ userId: "u-ada", start: 3, end: 7 }],
    },
    {
      reason: MentionRangeDropReason.Overlap,
      ranges: [
        { userId: "u-bo", start: 3, end: 7 },
        { userId: "u-ada", start: 3, end: 7 },
      ],
      kept: [{ userId: "u-ada", start: 3, end: 7 }],
    },
    {
      reason: MentionRangeDropReason.ForeignId,
      ranges: [{ userId: "u-x", start: 3, end: 7 }],
      kept: [],
    },
  ])("drops a $reason range and logs the count", ({ reason, ranges, kept }) => {
    expect(
      resolveMentionRanges({
        body: "hi @Ada bye",
        mentions: ["u-ada", "u-bo"],
        ranges,
        members: [],
        logContext: { organizationId: "org-1" },
      })
    ).toEqual(kept);

    const dropped = ranges.length - kept.length;
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      MENTION_RANGES_DROPPED_LOG_EVENT,
      expect.objectContaining({
        status: "warn",
        organizationId: "org-1",
        sentCount: ranges.length,
        keptCount: kept.length,
        droppedByReason: {
          [MentionRangeDropReason.OutOfBounds]: 0,
          [MentionRangeDropReason.NoAt]: 0,
          [MentionRangeDropReason.Overlap]: 0,
          [MentionRangeDropReason.ForeignId]: 0,
          [reason]: dropped,
        },
      })
    );
  });

  it("keeps no range and derives none for an explicit empty list", () => {
    expect(
      resolveMentionRanges({
        body: "hi @Ada Lovelace",
        mentions: ["u-ada"],
        ranges: [],
        members: [ada],
      })
    ).toEqual([]);
  });

  it("derives positions from each mentioned member's name and email when no ranges are sent", () => {
    expect(
      resolveMentionRanges({
        body: "👋 @Ada Lovelace and @bo@example.com",
        mentions: ["u-ada", "u-bo"],
        ranges: undefined,
        members: [bo, ada],
      })
    ).toEqual([
      { userId: "u-ada", start: 3, end: 16 },
      { userId: "u-bo", start: 21, end: 36 },
    ]);
  });

  it("derives no position for a member the comment does not mention", () => {
    expect(
      resolveMentionRanges({
        body: "@Ada Lovelace",
        mentions: [],
        ranges: undefined,
        members: [ada],
      })
    ).toEqual([]);
  });

  it("leaves a label two mentioned members share as text, and positions the rest", () => {
    expect(
      resolveMentionRanges({
        body: "@Ada Lovelace meet @bo@example.com",
        mentions: ["u-ada", "u-ada-2", "u-bo"],
        ranges: undefined,
        members: [ada, otherAda, bo],
      })
    ).toEqual([{ userId: "u-bo", start: 19, end: 34 }]);
  });
});
