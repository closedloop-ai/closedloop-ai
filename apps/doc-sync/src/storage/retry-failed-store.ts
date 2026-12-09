import type { Document, onStoreDocumentPayload } from "@hocuspocus/server";

export async function storeOrRetryLater<T>(
  payload: onStoreDocumentPayload,
  store: () => Promise<T>
): Promise<T> {
  const { document, instance } = payload;
  try {
    const stored = await store();
    failedStores.delete(document);
    return stored;
  } catch (error) {
    const failures = (failedStores.get(document) ?? 0) + 1;
    failedStores.set(document, failures);
    const debounceId = `onStoreDocument-${document.name}`;
    if (!instance.debouncer.isDebounced(debounceId)) {
      const delayMs = retryDelayMs(failures);
      instance.debouncer
        .debounce(
          debounceId,
          () => instance.storeDocumentHooks(document, payload, true),
          delayMs,
          delayMs
        )
        .catch(() => undefined);
    }
    throw error;
  }
}

const failedStores = new WeakMap<Document, number>();

const RETRY_DELAYS_MS: readonly number[] = [
  1000, 2000, 4000, 8000, 16_000, 30_000,
];

function retryDelayMs(failures: number): number {
  return RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length) - 1] ?? 0;
}
