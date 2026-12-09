import { createHash } from "node:crypto";

export function pickOwnerSlot(
  documentName: string,
  slots: readonly number[]
): number | undefined {
  let best: { slot: number; score: bigint } | undefined;
  for (const slot of slots) {
    const score = scoreOf(slot, documentName);
    if (
      best === undefined ||
      score > best.score ||
      (score === best.score && slot < best.slot)
    ) {
      best = { slot, score };
    }
  }
  return best?.slot;
}

function scoreOf(slot: number, documentName: string): bigint {
  return createHash("sha256")
    .update(`${slot}:${documentName}`)
    .digest()
    .readBigUInt64BE(0);
}
