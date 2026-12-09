import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import {
  locateMentionTokens,
  type MentionMatchUser,
  mentionMatchDisplayName,
} from "@repo/collaboration/shared/mention-matching";
import type { Prisma } from "@repo/database";
import { log } from "@repo/observability/log";
import { z } from "zod";

export function textBody(
  text: string,
  mentions?: readonly string[],
  ranges?: readonly MentionRange[]
): Prisma.InputJsonObject {
  const paragraph = {
    type: "paragraph",
    content: paragraphContent(text, ranges ?? []),
  } satisfies Prisma.InputJsonObject;

  return {
    type: "doc",
    content: [paragraph],
    ...(mentions && mentions.length > 0 ? { mentions: [...mentions] } : {}),
  } satisfies Prisma.InputJsonObject;
}

export function extractBodyMentions(body: unknown): string[] {
  if (!(body && typeof body === "object")) {
    return [];
  }
  const raw = (body as { mentions?: unknown }).mentions;
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter(
    (id): id is string => typeof id === "string" && id.length > 0
  );
}

export function extractCommentMentions(
  body: unknown,
  bodyFormat: CommentBodyFormat
): string[] {
  return bodyFormat === CommentBodyFormat.LiveblocksV1
    ? extractLiveblocksBodyMentions(body)
    : extractBodyMentions(body);
}

export function extractLiveblocksBodyMentions(body: unknown): string[] {
  const parsed = liveblocksBodyBlocksSchema.safeParse(body);
  if (!parsed.success) {
    return [];
  }
  const mentions = new Set<string>();
  for (const block of parsed.data.content) {
    const paragraph = liveblocksBlockChildrenSchema.safeParse(block);
    for (const child of paragraph.success ? paragraph.data.children : []) {
      const mention = liveblocksMentionSchema.safeParse(child);
      if (mention.success && isUserMention(mention.data.kind)) {
        mentions.add(mention.data.id);
      }
    }
  }
  return [...mentions];
}

function isUserMention(kind: string | undefined): boolean {
  return kind === undefined || kind === LIVEBLOCKS_USER_MENTION;
}

const LIVEBLOCKS_USER_MENTION = "user";

const liveblocksBodyBlocksSchema = z.object({ content: z.array(z.unknown()) });

const liveblocksBlockChildrenSchema = z.object({
  children: z.array(z.unknown()),
});

const liveblocksMentionSchema = z.object({
  type: z.literal("mention"),
  id: z.string().min(1),
  kind: z.string().optional(),
});

function plainParagraphContent(text: string): Prisma.InputJsonObject[] {
  return text ? [{ type: "text", text }] : [];
}

function paragraphContent(
  text: string,
  ranges: readonly MentionRange[]
): Prisma.InputJsonObject[] {
  const content: Prisma.InputJsonObject[] = [];
  let textStart = 0;
  for (const { userId, start, end } of ranges) {
    content.push(...plainParagraphContent(text.slice(textStart, start)), {
      type: "mention",
      attrs: { id: userId, label: text.slice(start + 1, end) },
    });
    textStart = end;
  }
  content.push(...plainParagraphContent(text.slice(textStart)));
  return content;
}

export const MentionRangeDropReason = {
  OutOfBounds: "out_of_bounds",
  NoAt: "no_at",
  Overlap: "overlap",
  ForeignId: "foreign_id",
} as const;
export type MentionRangeDropReason =
  (typeof MentionRangeDropReason)[keyof typeof MentionRangeDropReason];

export const MENTION_RANGES_DROPPED_LOG_EVENT =
  "comments.mention_ranges_dropped";

export type MentionRangeMember = MentionMatchUser & { id: string };

export function resolveMentionRanges(input: {
  body: string;
  mentions: readonly string[];
  ranges: readonly MentionRange[] | undefined;
  members: readonly MentionRangeMember[];
  logContext?: Readonly<Record<string, string>>;
}): MentionRange[] {
  return input.ranges === undefined
    ? deriveMentionRanges(input.body, input.mentions, input.members)
    : keepClientMentionRanges(input, input.ranges);
}

function deriveMentionRanges(
  body: string,
  mentions: readonly string[],
  members: readonly MentionRangeMember[]
): MentionRange[] {
  const mentioned = new Set(mentions);
  const candidates = members
    .filter((member) => mentioned.has(member.id))
    .map((member) => ({
      userId: member.id,
      texts: [mentionMatchDisplayName(member), member.email],
    }));
  const ranges: MentionRange[] = [];
  for (const match of locateMentionTokens(body, candidates)) {
    const [userId, ...others] = match.userIds;
    if (userId && others.length === 0) {
      ranges.push({ userId, start: match.start, end: match.end });
    }
  }
  return ranges;
}

function keepClientMentionRanges(
  input: {
    body: string;
    mentions: readonly string[];
    logContext?: Readonly<Record<string, string>>;
  },
  ranges: readonly MentionRange[]
): MentionRange[] {
  const allowed = new Set(input.mentions);
  const dropped: Record<MentionRangeDropReason, number> = {
    [MentionRangeDropReason.OutOfBounds]: 0,
    [MentionRangeDropReason.NoAt]: 0,
    [MentionRangeDropReason.Overlap]: 0,
    [MentionRangeDropReason.ForeignId]: 0,
  };
  const kept: MentionRange[] = [];
  const ordered = [...ranges].sort(
    (a, b) =>
      a.start - b.start || b.end - a.end || a.userId.localeCompare(b.userId)
  );
  for (const range of ordered) {
    const reason = mentionRangeDropReason(
      input.body,
      range,
      allowed,
      kept.at(-1)
    );
    if (reason) {
      dropped[reason] += 1;
    } else {
      kept.push({ userId: range.userId, start: range.start, end: range.end });
    }
  }
  if (kept.length < ranges.length) {
    log.warn(MENTION_RANGES_DROPPED_LOG_EVENT, {
      level: "warn",
      status: "warn",
      ...input.logContext,
      sentCount: ranges.length,
      keptCount: kept.length,
      droppedByReason: dropped,
    });
  }
  return kept;
}

function mentionRangeDropReason(
  body: string,
  range: MentionRange,
  allowed: ReadonlySet<string>,
  previous: MentionRange | undefined
): MentionRangeDropReason | null {
  const inBounds =
    Number.isInteger(range.start) &&
    Number.isInteger(range.end) &&
    range.start >= 0 &&
    range.end > range.start + 1 &&
    range.end <= body.length;
  if (!inBounds) {
    return MentionRangeDropReason.OutOfBounds;
  }
  if (body[range.start] !== "@") {
    return MentionRangeDropReason.NoAt;
  }
  if (previous && range.start < previous.end) {
    return MentionRangeDropReason.Overlap;
  }
  return allowed.has(range.userId) ? null : MentionRangeDropReason.ForeignId;
}

export type MentionNameSource = {
  firstName: string | null;
  lastName: string | null;
  email: string | null;
};

export type RenderedMentionBody = {
  text: string;
  mentionRanges?: MentionRange[];
};

export function renderMentionBody(
  body: unknown,
  plainText: string | null,
  members: ReadonlyMap<string, MentionNameSource>
): RenderedMentionBody {
  const stored = { text: plainText ?? "" };
  const doc = richMentionDocSchema.safeParse(body);
  if (!doc.success) {
    return stored;
  }
  let text = "";
  const mentionRanges: MentionRange[] = [];
  for (const node of doc.data.content[0].content) {
    const rendered = renderRichNode(node, members);
    if (rendered === null) {
      return stored;
    }
    if (rendered.userId) {
      const start = text.length;
      mentionRanges.push({
        userId: rendered.userId,
        start,
        end: start + rendered.text.length,
      });
    }
    text += rendered.text;
  }
  return mentionRanges.length > 0 ? { text, mentionRanges } : stored;
}

function renderRichNode(
  node: unknown,
  members: ReadonlyMap<string, MentionNameSource>
): { text: string; userId?: string } | null {
  const textNode = richTextNodeSchema.safeParse(node);
  if (textNode.success) {
    return { text: textNode.data.text };
  }
  const mention = richMentionNodeSchema.safeParse(node);
  if (mention.success) {
    const { id, label } = mention.data.attrs;
    const member = members.get(id);
    const name = member
      ? mentionMatchDisplayName({ ...member, email: member.email ?? "" })
      : "";
    return { text: `@${name || label}`, userId: id };
  }
  const labelOnly = richMentionLabelSchema.safeParse(node);
  return labelOnly.success ? { text: `@${labelOnly.data.attrs.label}` } : null;
}

const richMentionDocSchema = z.object({
  type: z.literal("doc"),
  content: z.tuple([
    z.object({
      type: z.literal("paragraph"),
      content: z.array(z.unknown()),
    }),
  ]),
});

const richTextNodeSchema = z.object({
  type: z.literal("text"),
  text: z.string(),
});

const richMentionLabelSchema = z.object({
  type: z.literal("mention"),
  attrs: z.object({ label: z.string().min(1) }),
});

const richMentionNodeSchema = z.object({
  type: z.literal("mention"),
  attrs: z.object({ id: z.string().min(1), label: z.string().min(1) }),
});
