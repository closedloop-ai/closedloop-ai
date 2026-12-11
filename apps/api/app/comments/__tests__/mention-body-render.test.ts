import { describe, expect, it } from "vitest";
import {
  type MentionNameSource,
  renderMentionBody,
  textBody,
} from "../mention-body";

const ANN = "user-ann";
const ANN_TWO = "user-ann-two";
const BODY = "hi @Ann Lee there";

function member(
  firstName: string | null,
  lastName: string | null,
  email: string | null = "someone@example.com"
): MentionNameSource {
  return { firstName, lastName, email };
}

const annBody = textBody(BODY, [ANN], [{ userId: ANN, start: 3, end: 11 }]);

describe("renderMentionBody", () => {
  it("renders a renamed member's current name and places it in the text", () => {
    const members = new Map([[ANN, member("Annie", "Smith")]]);

    expect(renderMentionBody(annBody, BODY, members)).toEqual({
      text: "hi @Annie Smith there",
      mentionRanges: [{ userId: ANN, start: 3, end: 15 }],
    });
  });

  it("keeps the stored label for a member the read did not load (D5)", () => {
    expect(renderMentionBody(annBody, BODY, new Map())).toEqual({
      text: BODY,
      mentionRanges: [{ userId: ANN, start: 3, end: 11 }],
    });
  });

  it("names a member with no name parts by email, and falls back to the label with neither", () => {
    const byEmail = new Map([[ANN, member(null, null, "ann@example.com")]]);
    const nameless = new Map([[ANN, member(null, " ", null)]]);

    expect(renderMentionBody(annBody, BODY, byEmail).text).toBe(
      "hi @ann@example.com there"
    );
    expect(renderMentionBody(annBody, BODY, nameless).text).toBe(BODY);
  });

  it("renders two members who share a name each under their own id", () => {
    const body = "@Ann Lee and @Ann Lee";
    const stored = textBody(
      body,
      [ANN, ANN_TWO],
      [
        { userId: ANN, start: 0, end: 8 },
        { userId: ANN_TWO, start: 13, end: 21 },
      ]
    );
    const members = new Map([
      [ANN, member("Ann", "Lee")],
      [ANN_TWO, member("Ann", "Park")],
    ]);

    expect(renderMentionBody(stored, body, members)).toEqual({
      text: "@Ann Lee and @Ann Park",
      mentionRanges: [
        { userId: ANN, start: 0, end: 8 },
        { userId: ANN_TWO, start: 13, end: 22 },
      ],
    });
  });

  it("places ranges in UTF-16 offsets after an emoji and CJK text", () => {
    const body = "😀 你好 @Ann x";
    const stored = textBody(body, [ANN], [{ userId: ANN, start: 6, end: 10 }]);

    const rendered = renderMentionBody(
      stored,
      body,
      new Map([[ANN, member("Bo", null)]])
    );

    expect(rendered).toEqual({
      text: "😀 你好 @Bo x",
      mentionRanges: [{ userId: ANN, start: 6, end: 9 }],
    });
    expect(rendered.text.slice(6, 9)).toBe("@Bo");
  });

  it("returns the stored plainText, with no ranges, for a doc with no mention node (AC-008)", () => {
    const legacy = textBody("hi @Ann Lee", [ANN]);
    const members = new Map([[ANN, member("Annie", "Smith")]]);

    const rendered = renderMentionBody(legacy, "stored text", members);

    expect(rendered).toEqual({ text: "stored text" });
    expect(rendered).not.toHaveProperty("mentionRanges");
  });

  it.each([
    ["a Liveblocks body", { version: 1, content: [] }],
    [
      "two paragraphs",
      {
        type: "doc",
        content: [
          paragraph({ type: "mention", attrs: { id: ANN, label: "Ann" } }),
          paragraph({ type: "text", text: "second" }),
        ],
      },
    ],
  ])("returns the stored plainText for %s", (_label, body) => {
    expect(renderMentionBody(body, "stored", new Map())).toEqual({
      text: "stored",
    });
  });

  it("returns an empty string when there is no plainText to fall back to", () => {
    expect(renderMentionBody(null, null, new Map())).toEqual({ text: "" });
  });

  it("renders a mention node with no readable id as its stored label, unplaced", () => {
    const body = {
      type: "doc",
      content: [
        paragraph(
          { type: "mention", attrs: { id: 7, label: "Old Name" } },
          { type: "text", text: " and " },
          { type: "mention", attrs: { id: ANN, label: "Ann Lee" } }
        ),
      ],
    };
    const members = new Map([[ANN, member("Annie", null)]]);

    expect(renderMentionBody(body, "stored", members)).toEqual({
      text: "@Old Name and @Annie",
      mentionRanges: [{ userId: ANN, start: 14, end: 20 }],
    });
  });

  it("returns the stored plainText when a node is unreadable", () => {
    const body = {
      type: "doc",
      content: [
        paragraph(
          { type: "mention", attrs: { id: ANN, label: "Ann Lee" } },
          { type: "image", src: "x.png" }
        ),
      ],
    };

    expect(renderMentionBody(body, "stored", new Map())).toEqual({
      text: "stored",
    });
  });
});

function paragraph(...content: unknown[]) {
  return { type: "paragraph", content };
}
