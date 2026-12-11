import { Harness } from "@repo/attribution-engine/model";
import { deriveAttributionFiles } from "@repo/attribution-engine/session";
import { buildAttributionResult } from "@repo/attribution-engine/wire-v1";
import { z } from "zod";
import { localDerivationSchema } from "./attribution-store.js";

export const attributionWorkerInput = z.object({
  sessionId: z.string().min(1),
  inputRevision: z.int().nonnegative(),
  sources: z
    .array(
      z.object({
        key: z.string().min(1),
        path: z.string().min(1),
        bytes: z.int().nonnegative(),
        harness: z.enum(Harness),
      })
    )
    .min(1),
  machineEvidence: z.array(
    localDerivationSchema.shape.evidence.extend({
      sessionId: z.string().min(1),
    })
  ),
});

export type AttributionWorkerInput = z.infer<typeof attributionWorkerInput>;

export async function deriveAttributionWork(input: AttributionWorkerInput) {
  const { sources, machineEvidence, ...identity } = input;
  const derived = await deriveAttributionFiles({ sources, machineEvidence });
  const sourceCoverage = sources.map(({ key }, index) => {
    const extent = derived.coverage[index];
    if (!extent || extent.failed) {
      throw new Error("Attribution source could not be read");
    }
    return {
      key,
      consumedBytes: extent.consumedBytes,
      unreadBytes: extent.unreadBytes,
    };
  });
  return {
    result: buildAttributionResult(derived, {
      ...identity,
      extentBytes: sourceCoverage.reduce(
        (sum, extent) => sum + extent.consumedBytes,
        0
      ),
      unreadSources: sourceCoverage.filter((extent) => extent.unreadBytes > 0)
        .length,
    }),
    evidence: {
      pushes: [...derived.evidence.pushes],
      pullHeads: [...derived.evidence.pullHeads],
    },
    events: derived.events,
    hasCommitEvidence: derived.hasCommitEvidence,
    sourceCoverage,
  };
}
