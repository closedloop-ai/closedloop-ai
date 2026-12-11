import { describe, expect, it } from "vitest";
import {
  locateMentionTokens,
  mentionMatchDisplayName,
  mentionQueryMatchesUser,
} from "../shared/mention-matching";

const ANN = { userId: "u-ann", texts: ["Ann", "ann@example.com"] };

describe("locateMentionTokens (PLN-2257 T-1.3)", () => {
  it("reports each match's span, from the @ to the end of the token", () => {
    expect(locateMentionTokens("hi @Ann, @ann@example.com", [ANN])).toEqual([
      { start: 3, end: 7, userIds: ["u-ann"] },
      { start: 9, end: 25, userIds: ["u-ann"] },
    ]);
  });

  it("reports every member whose text matched an ambiguous name", () => {
    const otherAnn = { userId: "u-ann-2", texts: ["Ann"] };
    expect(locateMentionTokens("@Ann", [ANN, otherAnn])).toEqual([
      { start: 0, end: 4, userIds: ["u-ann", "u-ann-2"] },
    ]);
  });

  it("counts offsets in UTF-16 code units", () => {
    expect(locateMentionTokens("👋 日本 @Ann", [ANN])).toEqual([
      { start: 6, end: 10, userIds: ["u-ann"] },
    ]);
  });

  it("finds nothing with no candidates or an empty text", () => {
    expect(locateMentionTokens("@Ann", [])).toEqual([]);
    expect(locateMentionTokens("@ x", [{ userId: "u", texts: [""] }])).toEqual(
      []
    );
  });

  it("skips an @ that follows a word character", () => {
    expect(locateMentionTokens("x@Ann", [ANN])).toEqual([]);
  });

  it("keeps looking past an @ that names no one", () => {
    expect(locateMentionTokens("@Bob @Ann", [ANN])).toEqual([
      { start: 5, end: 9, userIds: ["u-ann"] },
    ]);
  });

  it("lists a member once when two of its texts are the same", () => {
    expect(
      locateMentionTokens("@Ann", [{ userId: "u-ann", texts: ["Ann", "Ann"] }])
    ).toEqual([{ start: 0, end: 4, userIds: ["u-ann"] }]);
  });

  it("resolves two same-length names each to its own member", () => {
    const bob = { userId: "u-bob", texts: ["Bob"] };
    expect(locateMentionTokens("@Bob @Ann", [ANN, bob])).toEqual([
      { start: 0, end: 4, userIds: ["u-bob"] },
      { start: 5, end: 9, userIds: ["u-ann"] },
    ]);
  });
});

describe("mentionMatchDisplayName", () => {
  it("joins first and last name", () => {
    expect(
      mentionMatchDisplayName({
        firstName: "Ann",
        lastName: "Lee",
        email: "ann@example.com",
      })
    ).toBe("Ann Lee");
  });

  it("uses whichever name part is set, without stray spaces", () => {
    expect(
      mentionMatchDisplayName({
        firstName: null,
        lastName: "Lee",
        email: "lee@example.com",
      })
    ).toBe("Lee");
    expect(
      mentionMatchDisplayName({
        firstName: "Ann",
        lastName: null,
        email: "ann@example.com",
      })
    ).toBe("Ann");
  });

  it("falls back to the email when no name part is set", () => {
    expect(
      mentionMatchDisplayName({
        firstName: null,
        lastName: null,
        email: "nobody@example.com",
      })
    ).toBe("nobody@example.com");
    expect(
      mentionMatchDisplayName({
        firstName: " ",
        lastName: "",
        email: "blank@example.com",
      })
    ).toBe("blank@example.com");
  });
});

describe("mentionQueryMatchesUser", () => {
  const ann = { firstName: "Ann", lastName: "Lee", email: "al@example.com" };

  it("matches every member on an empty or whitespace query", () => {
    expect(mentionQueryMatchesUser(ann, "")).toBe(true);
    expect(mentionQueryMatchesUser(ann, "   ")).toBe(true);
  });

  it("matches the full name case-insensitively, after trimming the query", () => {
    expect(mentionQueryMatchesUser(ann, "  ANN L ")).toBe(true);
    expect(mentionQueryMatchesUser(ann, "lee")).toBe(true);
  });

  it("matches the email when the name does not", () => {
    expect(mentionQueryMatchesUser(ann, "AL@EX")).toBe(true);
  });

  it("rejects a query found in neither name nor email", () => {
    expect(mentionQueryMatchesUser(ann, "bob")).toBe(false);
  });

  it("reads a missing name part as empty, never as the text null", () => {
    const noName = { firstName: null, lastName: null, email: "x@example.com" };
    expect(mentionQueryMatchesUser(noName, "null")).toBe(false);
    expect(mentionQueryMatchesUser(noName, "x@")).toBe(true);
    expect(
      mentionQueryMatchesUser(
        { firstName: null, lastName: "Lee", email: "l@example.com" },
        "lee"
      )
    ).toBe(true);
  });
});
