import { Worker } from "node:worker_threads";
import type { AttributionWorkerInput } from "./attribution-derivation.js";
import { localDerivationSchema } from "./attribution-store.js";

export function deriveInAttributionWorker(
  input: AttributionWorkerInput,
  signal: AbortSignal
) {
  return new Promise<ReturnType<typeof localDerivationSchema.parse>>(
    (resolve, reject) => {
      signal.throwIfAborted();
      const worker = new Worker(
        new URL("./attribution-worker.js", import.meta.url),
        { workerData: input }
      );
      function stop() {
        worker.terminate().catch(() => undefined);
      }
      signal.addEventListener("abort", stop, { once: true });
      worker.once("exit", () => {
        signal.removeEventListener("abort", stop);
        reject(
          new Error("Attribution worker exited before returning a result")
        );
      });
      worker.once("error", reject);
      worker.once("message", (value: unknown) => {
        const parsed = localDerivationSchema.safeParse(value);
        if (parsed.success) {
          resolve(parsed.data);
        } else {
          reject(parsed.error);
        }
      });
    }
  );
}
