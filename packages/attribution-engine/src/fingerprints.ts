import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";

export const FingerprintRole = {
  Prior: "prior",
  Source: "source",
  Sink: "sink",
} as const;
export type FingerprintRole =
  (typeof FingerprintRole)[keyof typeof FingerprintRole];

export type Window = {
  bytes: number;
  end: number;
  hash: string;
  start: number;
};
export type Fingerprints = {
  path?: string;
  role: FingerprintRole;
  windows: Window[];
};

export const minimumFingerprintText = 140;

export function materialDigest(text: string | undefined): string | undefined {
  return text ? createHash("sha256").update(text).digest("hex") : undefined;
}

export function fingerprints(text: string): Window[] {
  if (text.length < minimumFingerprintText || text.length > 180_000) {
    return [];
  }
  const words = text.trim().split(whitespace);
  const candidates = new Map<string, Window>();
  for (const [start, word] of words.entries()) {
    if (word.length < 4 || crc32(word) % 32 !== 0) {
      continue;
    }
    for (const [width, minimum] of windows) {
      const end = start + width;
      if (end > words.length) {
        break;
      }
      const span = words.slice(start, end);
      const bytes = measure(span, minimum);
      if (bytes === undefined) {
        continue;
      }
      const hash = createHash("sha256")
        .update(span.join(" "))
        .digest("hex")
        .slice(0, 32);
      if (!candidates.has(hash)) {
        candidates.set(hash, { bytes, end, hash, start });
      }
    }
  }
  return [...candidates.values()].sort(byPriority).slice(0, 28);
}

function measure(span: readonly string[], minimum: number): number | undefined {
  if (
    new Set(span.map((term) => term.toLowerCase())).size <
    span.length * 0.7
  ) {
    return;
  }
  const text = span.join(" ");
  const bytes = Buffer.byteLength(text);
  if (bytes >= minimum && bytes <= 1000 && !generic.test(text)) {
    return bytes;
  }
}

function byPriority(left: Window, right: Window): number {
  return (
    Number.parseInt(left.hash.slice(0, 12), 16) -
      Number.parseInt(right.hash.slice(0, 12), 16) || left.start - right.start
  );
}

const whitespace = /\s+/u;
const generic =
  /(?:# AGENTS\.md|<system-reminder>|<environment_context>|node_modules|^\s*\{\s*"(?:properties|type)")/i;
const windows = [
  [12, 80],
  [24, 140],
  [42, 240],
] as const;
