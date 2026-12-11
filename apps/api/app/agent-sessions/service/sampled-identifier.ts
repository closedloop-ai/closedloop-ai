import { truncateToUtf8Bytes } from "@/lib/truncate-utf8";

export const MAX_SAMPLED_IDENTIFIER_BYTES = 256;

export const SAMPLED_IDENTIFIER_TRUNCATION_MARKER = "…[truncated]";

const SAMPLED_IDENTIFIER_TRUNCATION_MARKER_BYTES = Buffer.byteLength(
  SAMPLED_IDENTIFIER_TRUNCATION_MARKER,
  "utf8"
);

export function boundSampledIdentifier(value: string): string {
  const bounded = truncateToUtf8Bytes(
    value,
    MAX_SAMPLED_IDENTIFIER_BYTES - SAMPLED_IDENTIFIER_TRUNCATION_MARKER_BYTES
  );
  if (bounded.originalByteLength <= MAX_SAMPLED_IDENTIFIER_BYTES) {
    return value;
  }
  return `${bounded.text}${SAMPLED_IDENTIFIER_TRUNCATION_MARKER}`;
}
