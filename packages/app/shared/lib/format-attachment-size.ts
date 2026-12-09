const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * 1024;
const BYTES_PER_GB = BYTES_PER_MB * 1024;

function roundToTenth(value: number): number {
  return Number(value.toFixed(1));
}

export function formatAttachmentSize(sizeBytes: number): string {
  const kilobytes = Math.ceil(sizeBytes / BYTES_PER_KB);
  if (kilobytes < 1024) {
    return `${kilobytes} KB`;
  }

  const megabytes = roundToTenth(sizeBytes / BYTES_PER_MB);
  if (megabytes < 1024) {
    return `${megabytes.toFixed(1)} MB`;
  }

  return `${roundToTenth(sizeBytes / BYTES_PER_GB).toFixed(1)} GB`;
}
