const ATTACHMENT_STORAGE_KEY_REDACTION = "[attachment-storage-key]";

export const ATTACHMENT_STORAGE_KEY_PATTERN = /attachments\/[A-Za-z0-9._~/-]+/g;

export function redactAttachmentStorageKeys(message: string): string {
  return message.replaceAll(
    ATTACHMENT_STORAGE_KEY_PATTERN,
    ATTACHMENT_STORAGE_KEY_REDACTION
  );
}

export function getSafeAttachmentStorageErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return redactAttachmentStorageKeys(message);
}
