import { truncateUtf8 } from "@repo/observability/truncate-utf8";

export type Utf8Truncation = {
  text: string;
  byteLength: number;
  originalByteLength: number;
  truncated: boolean;
};

export function truncateToUtf8Bytes(
  text: string,
  maxBytes: number
): Utf8Truncation {
  const budget = Math.max(0, Math.floor(maxBytes));
  const originalByteLength = byteLengthOf(text);

  if (originalByteLength <= budget) {
    return {
      text,
      byteLength: originalByteLength,
      originalByteLength,
      truncated: false,
    };
  }

  const truncated = truncateUtf8(text, budget);
  return {
    text: truncated,
    byteLength: byteLengthOf(truncated),
    originalByteLength,
    truncated: true,
  };
}

function byteLengthOf(value: string): number {
  return Buffer.byteLength(value, "utf8");
}
