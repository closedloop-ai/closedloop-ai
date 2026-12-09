import type { TranscriptObserveInput } from "../../src/main/database/transcript-sync-store.js";
import {
  createTranscriptSyncStore,
  type TranscriptSyncStore,
} from "../../src/main/database/transcript-sync-store.js";
import { openTestPrisma } from "../prisma-test-utils.js";

export const T0 = "2026-07-09T00:00:00.000Z";

export function observeInput(
  overrides: Partial<TranscriptObserveInput> = {}
): TranscriptObserveInput {
  return {
    externalSessionId: "sess-1",
    fileKey: "main",
    sourceHarness: "claude",
    sourcePath: "/home/.claude/projects/p/sess-1.jsonl",
    sourcePathHash: "hash-1",
    mtimeMs: 1000,
    size: 500,
    syncClass: "backfill",
    now: T0,
    ...overrides,
  };
}

export async function withStore(
  run: (store: TranscriptSyncStore) => Promise<void>
): Promise<void> {
  const { prisma, close } = await openTestPrisma();
  try {
    await run(createTranscriptSyncStore(prisma));
  } finally {
    await close();
  }
}
