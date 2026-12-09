import { log } from "@repo/observability/log";

export async function purgeTranscriptObjectsBestEffort(
  keys: string[],
  message: string,
  context: Record<string, unknown> = {}
): Promise<void> {
  if (keys.length === 0) {
    return;
  }
  try {
    const { deleteTranscriptObjects } = await import(
      "@repo/aws/transcript-storage"
    );
    await deleteTranscriptObjects(keys);
  } catch (error) {
    log.error(message, {
      ...context,
      objectCount: keys.length,
      objectStorageKeys: keys,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
