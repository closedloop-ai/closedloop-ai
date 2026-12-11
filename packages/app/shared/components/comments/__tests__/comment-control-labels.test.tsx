import { CommentReactionEmoji } from "@repo/api/src/types/comment-thread-dto";
import { describe, expect, it } from "vitest";
import { ATTACH_FILES_LABEL } from "../../../lib/attach-files-label";
import {
  ADD_REACTION_LABEL,
  REMOVE_ATTACHMENT_LABEL,
  reactionDescription,
  reactionListDescription,
  USER_SELF_LABEL,
  USER_UNKNOWN_LABEL,
} from "../comment-control-labels";

const SIX = ["you", "Ada", "Bo", "Cy", "Di", "Ed"];

/**
 * PLN-2187 GAP-001 (operator ruling 2026-10-30): the unified card's reaction
 * and attachment controls say what Liveblocks' comment UI said on the same
 * controls. The expected strings are `@liveblocks/react-ui` 3.24.5's English
 * defaults, read from the package before it was removed (ISS-14087).
 */
describe("comment control labels", () => {
  it("are Liveblocks' English defaults for the same controls", () => {
    expect(ADD_REACTION_LABEL).toBe("Add reaction");
    expect(REMOVE_ATTACHMENT_LABEL).toBe("Remove attachment");
    expect(ATTACH_FILES_LABEL).toBe("Attach files");
    expect(reactionDescription(CommentReactionEmoji.Heart, 1)).toBe(
      `1 reaction, react with ${CommentReactionEmoji.Heart}`
    );
    expect(reactionDescription(CommentReactionEmoji.Heart, 2)).toBe(
      `2 reactions, react with ${CommentReactionEmoji.Heart}`
    );
  });

  it("build the reaction tooltip as Liveblocks' reaction list did", () => {
    const emoji = CommentReactionEmoji.ThumbsUp;

    expect(USER_SELF_LABEL).toBe("you");
    expect(USER_UNKNOWN_LABEL).toBe("Anonymous");
    expect(reactionListDescription(["you"], emoji)).toBe(
      `you reacted with ${emoji}`
    );
    expect(reactionListDescription(SIX, emoji)).toBe(
      `you, Ada, Bo, Cy, Di, and Ed reacted with ${emoji}`
    );
    expect(reactionListDescription([...SIX, "Fay"], emoji)).toBe(
      `you, Ada, Bo, Cy, Di, and 2 others reacted with ${emoji}`
    );
    expect(reactionListDescription([...SIX, "Fay", "Gus"], emoji)).toBe(
      `you, Ada, Bo, Cy, Di, and 3 others reacted with ${emoji}`
    );
  });
});
