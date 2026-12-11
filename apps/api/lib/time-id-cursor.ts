export type TimeIdCursor = { ms: number; id: string };

const MAX_DATE_MS = 8_640_000_000_000_000;

const INTEGER_MS = /^-?\d+$/;

export function encodeTimeIdCursor(ms: number, id: string): string {
  return Buffer.from(`${ms}:${id}`, "utf8").toString("base64url");
}

export function decodeTimeIdCursor(
  cursor: string | null | undefined,
  isValidId: (id: string) => boolean = isNonEmptyId
): TimeIdCursor | null {
  if (!cursor) {
    return null;
  }
  const decoded = Buffer.from(cursor, "base64url").toString("utf8");
  const sep = decoded.indexOf(":");
  if (sep === -1) {
    return null;
  }
  const msText = decoded.slice(0, sep);
  const ms = Number(msText);
  const id = decoded.slice(sep + 1);
  const isValidPosition =
    INTEGER_MS.test(msText) &&
    Number.isSafeInteger(ms) &&
    Math.abs(ms) <= MAX_DATE_MS &&
    isValidId(id);
  if (isValidPosition) {
    return { ms, id };
  }
  return null;
}

function isNonEmptyId(id: string): boolean {
  return id.length > 0;
}
