export function sessionHasParsedTranscript(
  metadata: { readonly messages?: unknown } | null | undefined
): boolean {
  return Array.isArray(metadata?.messages);
}

export const METADATA_MESSAGES_TRUNCATED_KEY = "messagesTruncated" as const;

export function sessionTranscriptMessagesTruncated(
  metadata: Readonly<Record<string, unknown>> | null | undefined
): boolean {
  return metadata?.[METADATA_MESSAGES_TRUNCATED_KEY] === true;
}
