import type { ArtifactActivityFeedItem } from "@repo/api/src/types/artifact-activity-feed";
import { decodeTimeIdCursor, encodeTimeIdCursor } from "@/lib/time-id-cursor";

export type DecodedCursor = { createdAtMs: number; id: string };

export function encodeCursor(item: ArtifactActivityFeedItem): string {
  return encodeTimeIdCursor(item.createdAt.getTime(), item.id);
}

export function decodeCursor(
  cursor: string | null | undefined
): DecodedCursor | null {
  const decoded = decodeTimeIdCursor(cursor);
  if (!decoded) {
    return null;
  }
  return { createdAtMs: decoded.ms, id: decoded.id };
}

export function compareDesc(
  a: ArtifactActivityFeedItem,
  b: ArtifactActivityFeedItem
): number {
  const at = a.createdAt.getTime();
  const bt = b.createdAt.getTime();
  if (at !== bt) {
    return bt - at;
  }
  if (a.id < b.id) {
    return 1;
  }
  if (a.id > b.id) {
    return -1;
  }
  return 0;
}

export function isAfterCursor(
  item: ArtifactActivityFeedItem,
  cursor: DecodedCursor
): boolean {
  const t = item.createdAt.getTime();
  if (t !== cursor.createdAtMs) {
    return t < cursor.createdAtMs;
  }
  return item.id < cursor.id;
}

export const FeedIdPrefix = {
  Creation: "creation",
  Event: "event",
  Version: "version",
  Derivation: "derivation",
  Comment: "comment",
} as const;
export type FeedIdPrefix = (typeof FeedIdPrefix)[keyof typeof FeedIdPrefix];

export type FeedQueryContext = {
  organizationId: string;
  artifactId: string;
  cursor: DecodedCursor | null;
  take: number;
};

type KeysetFragment = Record<string, unknown>;

export function keysetCreatedAtFragment(
  cursor: DecodedCursor | null,
  prefix: FeedIdPrefix
): KeysetFragment {
  if (!cursor) {
    return {};
  }
  const boundary = new Date(cursor.createdAtMs);
  const strictlyBefore = { createdAt: { lt: boundary } };

  const cursorPrefixSep = cursor.id.indexOf(":");
  const cursorPrefix =
    cursorPrefixSep === -1 ? cursor.id : cursor.id.slice(0, cursorPrefixSep);

  if (cursorPrefix === prefix) {
    const cursorRaw = cursor.id.slice(cursorPrefixSep + 1);
    return {
      OR: [strictlyBefore, { createdAt: boundary, id: { lt: cursorRaw } }],
    };
  }

  if (prefix < cursorPrefix) {
    return { OR: [strictlyBefore, { createdAt: boundary }] };
  }
  return strictlyBefore;
}
