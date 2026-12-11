import { fromBase64Url, toBase64Url } from "./base64url.ts";

export type SessionEventCursor = {
  createdAt: string;
  externalEventId: string;
};

const CURSOR_PART_SEPARATOR = ":";

export function encodeSessionEventCursor(
  position: SessionEventCursor
): string | null {
  const complete =
    isNonEmptyString(position.createdAt) &&
    isNonEmptyString(position.externalEventId);
  if (!complete) {
    return null;
  }
  return toBase64Url(
    `${encodeURIComponent(position.createdAt)}${CURSOR_PART_SEPARATOR}${encodeURIComponent(position.externalEventId)}`
  );
}

export function decodeSessionEventCursor(
  cursor: string | null | undefined
): SessionEventCursor | null {
  if (!cursor) {
    return null;
  }
  const decoded = fromBase64Url(cursor);
  if (decoded === null) {
    return null;
  }
  const separator = decoded.indexOf(CURSOR_PART_SEPARATOR);
  if (separator === -1) {
    return null;
  }
  try {
    const createdAt = decodeURIComponent(decoded.slice(0, separator));
    const externalEventId = decodeURIComponent(decoded.slice(separator + 1));
    if (createdAt.length === 0 || externalEventId.length === 0) {
      return null;
    }
    return { createdAt, externalEventId };
  } catch {
    return null;
  }
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}
