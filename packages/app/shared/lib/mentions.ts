import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import {
  locateMentionTokens,
  mentionMatchDisplayName,
  mentionQueryMatchesUser,
  WORD_CHAR_PATTERN,
} from "@repo/collaboration/shared/mention-matching";

const WHITESPACE_PATTERN = /\s/;

export type MentionUser = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
  avatarUrl?: string | null;
  active: boolean;
};

export function mentionDisplayName(user: {
  firstName: string | null;
  lastName: string | null;
  email: string;
}): string {
  return mentionMatchDisplayName(user);
}

export function filterMentionCandidates<T extends MentionUser>(
  users: readonly T[],
  query: string
): T[] {
  return users.filter(
    (user) => user.active && mentionQueryMatchesUser(user, query)
  );
}

export function resolveMentionLabel(
  userId: string,
  usersById: ReadonlyMap<string, MentionUser>
): string {
  const user = usersById.get(userId);
  return user ? mentionDisplayName(user) : "Unknown user";
}

export function findActiveMentionQuery(
  value: string,
  caret: number
): { start: number; query: string } | null {
  const upToCaret = value.slice(0, caret);
  const at = upToCaret.lastIndexOf("@");
  if (at < 0) {
    return null;
  }
  const query = upToCaret.slice(at + 1);
  if (WHITESPACE_PATTERN.test(query)) {
    return null;
  }
  const charBefore = at > 0 ? upToCaret[at - 1] : "";
  if (charBefore && !WHITESPACE_PATTERN.test(charBefore)) {
    return null;
  }
  return { start: at, query };
}

export function applyMentionSelection(input: {
  value: string;
  caret: number;
  start: number;
  label: string;
}): { value: string; caret: number } {
  const { value, caret, start, label } = input;
  const before = value.slice(0, start);
  const after = value.slice(caret);
  const inserted = `@${label} `;
  return {
    value: `${before}${inserted}${after}`,
    caret: before.length + inserted.length,
  };
}

export function seedMentionsFromIds(
  userIds: readonly string[],
  usersById: ReadonlyMap<string, MentionUser>
): MentionUser[] {
  const seeded: MentionUser[] = [];
  for (const id of userIds) {
    const user = usersById.get(id);
    if (user) {
      seeded.push(user);
    }
  }
  return seeded;
}

export type CommentBodySegment =
  | { kind: "text"; text: string }
  | {
      kind: "mention";
      userId: string;
      text?: string;
    };

export function segmentCommentMentions(
  body: string,
  mentionIds: readonly string[],
  usersById: ReadonlyMap<string, MentionUser>
): CommentBodySegment[] {
  const candidates = mentionIds.map((userId) => {
    const user = usersById.get(userId);
    return {
      userId,
      texts: user ? [userId, mentionDisplayName(user), user.email] : [userId],
    };
  });
  const segments: CommentBodySegment[] = [];
  let textStart = 0;
  for (const match of locateMentionTokens(body, candidates)) {
    if (match.start > textStart) {
      segments.push({ kind: "text", text: body.slice(textStart, match.start) });
    }
    segments.push({ kind: "mention", userId: match.userIds[0] });
    textStart = match.end;
  }
  if (textStart < body.length) {
    segments.push({ kind: "text", text: body.slice(textStart) });
  }
  return segments;
}

export function segmentCommentMentionRanges(
  body: string,
  ranges: readonly MentionRange[]
): CommentBodySegment[] {
  const segments: CommentBodySegment[] = [];
  let textStart = 0;
  for (const range of placedMentionRanges(body, ranges)) {
    if (range.start > textStart) {
      segments.push({ kind: "text", text: body.slice(textStart, range.start) });
    }
    segments.push({
      kind: "mention",
      userId: range.userId,
      text: body.slice(range.start + 1, range.end),
    });
    textStart = range.end;
  }
  if (textStart < body.length) {
    segments.push({ kind: "text", text: body.slice(textStart) });
  }
  return segments;
}

export function rebaseMentionRanges(
  prevValue: string,
  nextValue: string,
  ranges: readonly MentionRange[],
  caret?: number
): MentionRange[] {
  if (prevValue === nextValue) {
    return [...ranges];
  }
  const { prefix, suffix } = editBounds(prevValue, nextValue, caret);
  const prevEditEnd = prevValue.length - suffix;
  const shift = nextValue.length - prevValue.length;
  const rebased: MentionRange[] = [];
  for (const range of ranges) {
    if (range.end <= prefix) {
      const glued =
        range.end === prefix &&
        WORD_CHAR_PATTERN.test(nextValue[range.end] ?? "");
      if (!glued) {
        rebased.push(range);
      }
    } else if (range.start >= prevEditEnd) {
      const start = range.start + shift;
      const glued =
        range.start === prevEditEnd &&
        WORD_CHAR_PATTERN.test(nextValue[start - 1] ?? "");
      if (!glued) {
        rebased.push({ ...range, start, end: range.end + shift });
      }
    }
  }
  return rebased;
}

export function seedMentionRanges(
  text: string,
  ranges: readonly MentionRange[] | undefined,
  mentionedUsers: readonly MentionUser[]
): MentionRange[] {
  if (ranges) {
    return placedMentionRanges(text, ranges);
  }
  const candidates = mentionedUsers.map((user) => ({
    userId: user.id,
    texts: [mentionDisplayName(user), user.email],
  }));
  return locateMentionTokens(text, candidates).flatMap((match) =>
    match.userIds.length === 1
      ? [{ userId: match.userIds[0], start: match.start, end: match.end }]
      : []
  );
}

export function restoreMentionRanges(
  text: string,
  ranges: readonly MentionRange[],
  picked: readonly MentionUser[]
): MentionRange[] {
  const ranged = new Set(ranges.map((range) => range.userId));
  const candidates = picked
    .filter((user) => !ranged.has(user.id))
    .map((user) => ({
      userId: user.id,
      texts: [mentionDisplayName(user), user.email],
    }));
  if (candidates.length === 0) {
    return [...ranges];
  }
  const restored = locateMentionTokens(text, candidates).flatMap((match) =>
    match.userIds.length === 1 &&
    !ranges.some((range) => range.start < match.end && match.start < range.end)
      ? [{ userId: match.userIds[0], start: match.start, end: match.end }]
      : []
  );
  if (restored.length === 0) {
    return [...ranges];
  }
  return [...ranges, ...restored].sort((a, b) => a.start - b.start);
}

export function mentionRangesField(
  ranges: readonly MentionRange[] | undefined
): { mentionRanges?: MentionRange[] } {
  return ranges?.length ? { mentionRanges: [...ranges] } : {};
}

function editBounds(
  prev: string,
  next: string,
  caret: number | undefined
): { prefix: number; suffix: number } {
  const maxShared = Math.min(prev.length, next.length);
  if (caret === undefined || !Number.isFinite(caret)) {
    const prefix = sharedPrefixLength(prev, next, maxShared);
    return {
      prefix,
      suffix: sharedSuffixLength(prev, next, maxShared - prefix),
    };
  }
  const anchor = Math.min(Math.max(0, caret), next.length);
  const suffix = sharedSuffixLength(
    prev,
    next,
    Math.min(maxShared, next.length - anchor)
  );
  return {
    prefix: sharedPrefixLength(
      prev,
      next,
      Math.min(maxShared - suffix, anchor)
    ),
    suffix,
  };
}

function sharedPrefixLength(prev: string, next: string, limit: number): number {
  let length = 0;
  while (length < limit && prev[length] === next[length]) {
    length += 1;
  }
  return length;
}

function sharedSuffixLength(prev: string, next: string, limit: number): number {
  let length = 0;
  while (length < limit && prev.at(-1 - length) === next.at(-1 - length)) {
    length += 1;
  }
  return length;
}

function placedMentionRanges(
  body: string,
  ranges: readonly MentionRange[]
): MentionRange[] {
  const ordered = [...ranges].sort(
    (a, b) => a.start - b.start || a.end - b.end
  );
  const placed: MentionRange[] = [];
  let placedEnd = 0;
  for (const range of ordered) {
    if (
      range.start < placedEnd ||
      range.end <= range.start + 1 ||
      range.end > body.length ||
      body[range.start] !== "@"
    ) {
      continue;
    }
    placed.push(range);
    placedEnd = range.end;
  }
  return placed;
}
