import { describe, expect, it } from "vitest";
import {
  applyMentionSelection,
  filterMentionCandidates,
  findActiveMentionQuery,
  type MentionUser,
  mentionDisplayName,
  rebaseMentionRanges,
  resolveMentionLabel,
  restoreMentionRanges,
  seedMentionRanges,
  segmentCommentMentionRanges,
  segmentCommentMentions,
} from "../mentions";

const ada: MentionUser = {
  id: "u-ada",
  firstName: "Ada",
  lastName: "Lovelace",
  email: "ada@example.com",
  active: true,
};
const grace: MentionUser = {
  id: "u-grace",
  firstName: null,
  lastName: null,
  email: "grace@example.com",
  active: true,
};
const inactive: MentionUser = {
  id: "u-old",
  firstName: "Old",
  lastName: "Account",
  email: "old@example.com",
  active: false,
};

describe("mentionDisplayName", () => {
  it("prefers 'First Last', falling back to email", () => {
    expect(mentionDisplayName(ada)).toBe("Ada Lovelace");
    expect(mentionDisplayName(grace)).toBe("grace@example.com");
  });
});

describe("filterMentionCandidates", () => {
  it("returns all active members for an empty query and drops inactive", () => {
    const result = filterMentionCandidates([ada, grace, inactive], "");
    expect(result.map((u) => u.id)).toEqual(["u-ada", "u-grace"]);
  });

  it("matches on name (case-insensitive)", () => {
    const result = filterMentionCandidates([ada, grace], "love");
    expect(result.map((u) => u.id)).toEqual(["u-ada"]);
  });

  it("matches on email when the name does not match", () => {
    const result = filterMentionCandidates([ada, grace], "grace@");
    expect(result.map((u) => u.id)).toEqual(["u-grace"]);
  });

  it("never surfaces inactive members even on a matching query", () => {
    expect(filterMentionCandidates([inactive], "old")).toEqual([]);
  });
});

describe("findActiveMentionQuery", () => {
  it("detects an @query at the start of input", () => {
    expect(findActiveMentionQuery("@ad", 3)).toEqual({ start: 0, query: "ad" });
  });

  it("detects an @query after whitespace", () => {
    expect(findActiveMentionQuery("hi @gr", 6)).toEqual({
      start: 3,
      query: "gr",
    });
  });

  it("returns null when @ is mid-word (e.g. an email)", () => {
    expect(findActiveMentionQuery("ada@example", 11)).toBeNull();
  });

  it("returns null once whitespace closes the token", () => {
    expect(findActiveMentionQuery("@Ada Lovelace ", 14)).toBeNull();
  });
});

describe("applyMentionSelection", () => {
  it("replaces the @query token with '@Label ' and returns the new caret", () => {
    const result = applyMentionSelection({
      value: "hi @ad",
      caret: 6,
      start: 3,
      label: "Ada Lovelace",
    });
    expect(result.value).toBe("hi @Ada Lovelace ");
    expect(result.caret).toBe(result.value.length);
  });

  it("preserves text after the caret", () => {
    const result = applyMentionSelection({
      value: "@ad done",
      caret: 3,
      start: 0,
      label: "Ada Lovelace",
    });
    expect(result.value).toBe("@Ada Lovelace  done");
  });
});

describe("resolveMentionLabel", () => {
  it("resolves a known id to its display name", () => {
    const map = new Map([[ada.id, ada]]);
    expect(resolveMentionLabel("u-ada", map)).toBe("Ada Lovelace");
  });

  it("resolves an unknown id to a generic label rather than the raw id", () => {
    expect(resolveMentionLabel("missing", new Map())).toBe("Unknown user");
  });
});

describe("segmentCommentMentions", () => {
  const ann: MentionUser = {
    id: "u-ann",
    firstName: "Ann",
    lastName: null,
    email: "ann@example.com",
    active: true,
  };
  const annLee: MentionUser = {
    id: "u-ann-lee",
    firstName: "Ann",
    lastName: "Lee",
    email: "lee@example.com",
    active: true,
  };
  const members = new Map([ann, annLee, ada].map((user) => [user.id, user]));

  it("matches each mentioned member by @id, @name and @email, and leaves other @words as text", () => {
    const body =
      "@u-ann and @Ann Lee, cc @ann@example.com; ping @someone, @Ada Lovelace";
    expect(segmentCommentMentions(body, [ann.id, annLee.id], members)).toEqual([
      { kind: "mention", userId: ann.id },
      { kind: "text", text: " and " },
      { kind: "mention", userId: annLee.id },
      { kind: "text", text: ", cc " },
      { kind: "mention", userId: ann.id },
      { kind: "text", text: "; ping @someone, @Ada Lovelace" },
    ]);
  });

  it("reads the longest name first, and never a name inside a longer word or an address", () => {
    expect(
      segmentCommentMentions(
        "@Ann Lee @Annabel x@Ann",
        [ann.id, annLee.id],
        members
      )
    ).toEqual([
      { kind: "mention", userId: annLee.id },
      { kind: "text", text: " @Annabel x@Ann" },
    ]);
  });

  it("matches an id with no member only as @id", () => {
    expect(segmentCommentMentions("hi @u-gone!", ["u-gone"], members)).toEqual([
      { kind: "text", text: "hi " },
      { kind: "mention", userId: "u-gone" },
      { kind: "text", text: "!" },
    ]);
  });

  it("returns the body as one text run when nothing is mentioned", () => {
    expect(segmentCommentMentions("@Ann Lee", [], members)).toEqual([
      { kind: "text", text: "@Ann Lee" },
    ]);
  });

  it("gives a name two mentioned members share to the first one listed", () => {
    const otherAnn: MentionUser = { ...ann, id: "u-ann-2", email: "a2@x.io" };
    const both = new Map([ann, otherAnn].map((user) => [user.id, user]));
    expect(segmentCommentMentions("@Ann", [otherAnn.id, ann.id], both)).toEqual(
      [{ kind: "mention", userId: otherAnn.id }]
    );
  });
});

describe("segmentCommentMentionRanges (PLN-2257 T-1.4)", () => {
  it("splits at the given positions with no name matching", () => {
    expect(
      segmentCommentMentionRanges("hi @Grace Hopper and @Grace Hopper!", [
        { userId: "u-2", start: 21, end: 34 },
        { userId: "u-1", start: 3, end: 16 },
      ])
    ).toEqual([
      { kind: "text", text: "hi " },
      { kind: "mention", userId: "u-1", text: "Grace Hopper" },
      { kind: "text", text: " and " },
      { kind: "mention", userId: "u-2", text: "Grace Hopper" },
      { kind: "text", text: "!" },
    ]);
  });

  it("leaves an out-of-bounds, empty or overlapping range as text", () => {
    expect(
      segmentCommentMentionRanges("@Ada x", [
        { userId: "u-1", start: 0, end: 4 },
        { userId: "u-2", start: 2, end: 5 },
        { userId: "u-3", start: 5, end: 5 },
        { userId: "u-4", start: 5, end: 9 },
      ])
    ).toEqual([
      { kind: "mention", userId: "u-1", text: "Ada" },
      { kind: "text", text: " x" },
    ]);
  });

  it("leaves a range not starting at an @, or holding only the @, as text", () => {
    expect(
      segmentCommentMentionRanges("x @Ada @", [
        { userId: "u-1", start: 1, end: 6 },
        { userId: "u-2", start: 7, end: 8 },
      ])
    ).toEqual([{ kind: "text", text: "x @Ada @" }]);
  });

  it("returns the body as one text run with no ranges", () => {
    expect(segmentCommentMentionRanges("@Ada", [])).toEqual([
      { kind: "text", text: "@Ada" },
    ]);
  });
});

describe("rebaseMentionRanges (PLN-2257 T-4.1)", () => {
  const prev = "hi @Ann Lee ok";
  const ann = { userId: "u-1", start: 3, end: 11 };

  it.each([
    ["an insert before", "oh hi @Ann Lee ok", [{ ...ann, start: 6, end: 14 }]],
    ["an insert inside", "hi @Ann B. Lee ok", []],
    ["an insert after", "hi @Ann Lee ok!", [ann]],
    ["a delete before", "i @Ann Lee ok", [{ ...ann, start: 2, end: 10 }]],
    ["a delete inside", "hi @An Lee ok", []],
    ["a delete after", "hi @Ann Lee", [ann]],
    ["a replace before", "hello @Ann Lee ok", [{ ...ann, start: 6, end: 14 }]],
    ["a replace inside", "hi @Bob Lee ok", []],
    ["a replace after", "hi @Ann Lee, yes", [ann]],
    ["punctuation typed after the name", "hi @Ann Lee's ok", [ann]],
    ["a letter typed onto the end of the name", "hi @Ann Leex ok", []],
    ["a letter typed onto the @", "hi x@Ann Lee ok", []],
  ])("rebases a range across %s", (_edit, next, expected) => {
    expect(rebaseMentionRanges(prev, next, [ann])).toEqual(expected);
  });

  it("drops a range whose name gained a repeated letter, wherever the diff places it", () => {
    expect(
      rebaseMentionRanges("@Ann ", "@Annn ", [
        { userId: "u-1", start: 0, end: 4 },
      ])
    ).toEqual([]);
  });

  it("keeps an untouched range when the edit drops its neighbor", () => {
    const ranges = [
      { userId: "u-1", start: 0, end: 4 },
      { userId: "u-2", start: 9, end: 12 },
    ];
    expect(rebaseMentionRanges("@Ann and @Bo", "@Ann and @B", ranges)).toEqual([
      ranges[0],
    ]);
  });

  it("returns the ranges unchanged when the text did not change", () => {
    const ranges = [{ userId: "u-1", start: 0, end: 4 }];
    expect(rebaseMentionRanges("@Ann", "@Ann", ranges)).toEqual(ranges);
  });

  it("counts an emoji before a range as two UTF-16 units", () => {
    const before = "😀 @Ann ok";
    const ranges = [{ userId: "u-1", start: 3, end: 7 }];
    const inserted = "😀🎉 @Ann ok";
    const [moved] = rebaseMentionRanges(before, inserted, ranges);
    expect(moved).toEqual({ userId: "u-1", start: 5, end: 9 });
    expect(inserted.slice(moved.start, moved.end)).toBe("@Ann");
    expect(rebaseMentionRanges(before, " @Ann ok", ranges)).toEqual([
      { userId: "u-1", start: 1, end: 5 },
    ]);
    expect(rebaseMentionRanges(before, "😀 @An😀n ok", ranges)).toEqual([]);
  });

  it("places a delete of the first of two identical tokens at the caret", () => {
    const ranges = [
      { userId: "u-a", start: 0, end: 4 },
      { userId: "u-b", start: 5, end: 9 },
    ];
    expect(rebaseMentionRanges("@Ann @Ann ", "@Ann ", ranges, 0)).toEqual([
      { userId: "u-b", start: 0, end: 4 },
    ]);
  });

  it("places an insert of an identical token before a range at the caret", () => {
    const ranges = [{ userId: "u-1", start: 0, end: 4 }];
    expect(rebaseMentionRanges("@Ann", "@Ann @Ann", ranges, 5)).toEqual([
      { userId: "u-1", start: 5, end: 9 },
    ]);
  });
});

describe("seedMentionRanges (PLN-2257 T-4.1)", () => {
  const annOne: MentionUser = {
    id: "u-ann-1",
    firstName: "Ann",
    lastName: "Lee",
    email: "ann1@example.com",
    active: true,
  };
  const annTwo: MentionUser = {
    ...annOne,
    id: "u-ann-2",
    email: "ann2@example.com",
  };
  const users = [ada, annOne, annTwo];

  it("returns the stored ranges that sit in the text, in order", () => {
    expect(
      seedMentionRanges(
        "@Ann Lee @Ann Lee",
        [
          { userId: "u-ann-1", start: 9, end: 17 },
          { userId: "u-ann-2", start: 0, end: 8 },
          { userId: "u-ada", start: 2, end: 6 },
        ],
        users
      )
    ).toEqual([
      { userId: "u-ann-2", start: 0, end: 8 },
      { userId: "u-ann-1", start: 9, end: 17 },
    ]);
  });

  it("finds nothing by name when the comment stores an empty range list", () => {
    expect(seedMentionRanges("@Ada Lovelace", [], [ada])).toEqual([]);
  });

  it("places a legacy comment's unambiguous names and emails, and leaves a shared name as text", () => {
    const text = "@Ada Lovelace, @Ann Lee and @ann2@example.com @u-gone";
    expect(seedMentionRanges(text, undefined, users)).toEqual([
      { userId: "u-ada", start: 0, end: 13 },
      {
        userId: "u-ann-2",
        start: text.indexOf("@ann2"),
        end: text.indexOf(" @u-gone"),
      },
    ]);
  });
});

describe("restoreMentionRanges (PLN-2257 T-4.1)", () => {
  const annOne: MentionUser = {
    id: "u-ann-1",
    firstName: "Ann",
    lastName: null,
    email: "ann1@example.com",
    active: true,
  };
  const annTwo: MentionUser = {
    ...annOne,
    id: "u-ann-2",
    email: "ann2@example.com",
  };

  it("gives a picked member without a range one at their name or email", () => {
    const text = "hi @Ada Lovelace and @ann2@example.com";
    expect(restoreMentionRanges(text, [], [ada, annTwo])).toEqual([
      { userId: "u-ada", start: 3, end: 16 },
      { userId: "u-ann-2", start: 21, end: text.length },
    ]);
  });

  it("leaves a token two rangeless members share as text", () => {
    expect(restoreMentionRanges("@Ann", [], [annOne, annTwo])).toEqual([]);
  });

  it("restores a shared name for the one member still without a range", () => {
    const ranges = [{ userId: "u-ann-1", start: 0, end: 4 }];
    expect(restoreMentionRanges("@Ann @Ann", ranges, [annOne, annTwo])).toEqual(
      [...ranges, { userId: "u-ann-2", start: 5, end: 9 }]
    );
  });

  it("does not restore over a kept range", () => {
    const ranges = [{ userId: "u-ann-2", start: 0, end: 4 }];
    expect(restoreMentionRanges("@Ann ", ranges, [annOne, annTwo])).toEqual(
      ranges
    );
  });

  it("skips a token glued to a word character", () => {
    expect(
      restoreMentionRanges("x@Ada Lovelace @Ada Lovelacex", [], [ada])
    ).toEqual([]);
  });
});
