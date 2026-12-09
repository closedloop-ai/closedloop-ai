import {
  isMediaMimeType,
  maxAttachmentSizeBytesForMimeType,
} from "@repo/api/src/types/attachment";
import { formatAttachmentSize } from "./format-attachment-size";

export function attachmentTooLargeMessage(file: {
  size: number;
  type: string;
}): string | null {
  const maxSizeBytes = maxAttachmentSizeBytesForMimeType(file.type);
  if (file.size <= maxSizeBytes) {
    return null;
  }
  const sizeLabel = formatAttachmentSize(maxSizeBytes);
  return isMediaMimeType(file.type)
    ? `Video and audio files must be ${sizeLabel} or smaller`
    : `Files must be ${sizeLabel} or smaller`;
}
