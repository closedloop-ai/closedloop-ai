import {
  readRuntimeStatus,
  useRuntimeStatusValue,
} from "./use-runtime-status-poll";

export type FileAccessBlock = {
  harness: string;
  path: string;
};

const NO_FILE_ACCESS_BLOCKS: FileAccessBlock[] = [];

export function parseFileAccessBlocks(status: unknown): FileAccessBlock[] {
  const blocks = readRuntimeStatus(status).fileAccessBlocks;
  if (!Array.isArray(blocks)) {
    return NO_FILE_ACCESS_BLOCKS;
  }
  const valid = blocks.filter(isFileAccessBlock);
  return valid.length > 0 ? valid : NO_FILE_ACCESS_BLOCKS;
}

export function useFileAccessBlocks(active: boolean): FileAccessBlock[] {
  return (
    useRuntimeStatusValue(active, parseFileAccessBlocks) ??
    NO_FILE_ACCESS_BLOCKS
  );
}

function isFileAccessBlock(value: unknown): value is FileAccessBlock {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    "harness" in value &&
    typeof value.harness === "string" &&
    "path" in value &&
    typeof value.path === "string"
  );
}
