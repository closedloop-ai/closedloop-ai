import { createHash } from "node:crypto";

export function shortContentHash(
  value: string | undefined | null
): string | null {
  return value == null
    ? null
    : createHash("sha256").update(value).digest("hex").slice(0, 12);
}
