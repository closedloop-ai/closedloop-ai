"use client";

import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import { useState } from "react";
import {
  type MentionUser,
  mentionDisplayName,
  rebaseMentionRanges,
  restoreMentionRanges,
  seedMentionRanges,
} from "../lib/mentions";

type TrackedMentionRanges = {
  value: string;
  ranges: readonly MentionRange[];
  picked: readonly MentionUser[];
};

export function useMentionRanges({
  value,
  initialMentionRanges,
  initialMentions,
}: {
  value: string;
  initialMentionRanges?: readonly MentionRange[];
  initialMentions?: readonly MentionUser[];
}) {
  const [tracked, setTracked] = useState<TrackedMentionRanges>(() => ({
    value,
    ranges: seedMentionRanges(
      value,
      initialMentionRanges,
      initialMentions ?? []
    ),
    picked: initialMentions ?? [],
  }));
  let current = tracked;
  if (tracked.value !== value) {
    const picked = value === "" ? [] : tracked.picked;
    current = {
      value,
      ranges: restoreMentionRanges(
        value,
        rebaseMentionRanges(tracked.value, value, tracked.ranges),
        picked
      ),
      picked,
    };
    setTracked(current);
  }

  function track(
    nextValue: string,
    {
      caret,
      pick,
    }: { caret?: number; pick?: { user: MentionUser; start: number } } = {}
  ): MentionRange[] {
    let ranges = rebaseMentionRanges(
      current.value,
      nextValue,
      current.ranges,
      caret
    );
    let picked = nextValue === "" ? [] : current.picked;
    if (pick) {
      const range = {
        userId: pick.user.id,
        start: pick.start,
        end: pick.start + 1 + mentionDisplayName(pick.user).length,
      };
      ranges = [
        ...ranges.filter(
          (kept) => kept.end <= range.start || kept.start >= range.end
        ),
        range,
      ].sort((a, b) => a.start - b.start);
      if (!picked.some((user) => user.id === pick.user.id)) {
        picked = [...picked, pick.user];
      }
    }
    ranges = restoreMentionRanges(nextValue, ranges, picked);
    setTracked({ value: nextValue, ranges, picked });
    return ranges;
  }

  return { ranges: current.ranges, track };
}

export function mentionIdsOfRanges(ranges: readonly MentionRange[]): string[] {
  return [...new Set(ranges.map((range) => range.userId))];
}
