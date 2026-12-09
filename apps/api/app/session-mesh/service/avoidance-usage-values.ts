import type {
  PricedShare,
  RecipientShare,
} from "@repo/lib/allocation/allocation-contract";
import { MICROS_PER_USD } from "@/app/agent-sessions/service/attribution/session-allocation-inputs";
import type { SessionUsageAllocation } from "@/app/agent-sessions/service/attribution/session-allocation-service";

export function measuredSharedUsage(
  usage: SessionUsageAllocation | null,
  share: RecipientShare | undefined,
  money: PricedShare | undefined
) {
  if (!(usage && share) || usage.unitCount === 0) {
    return { tokens: null, costUsd: null };
  }
  const unresolved =
    usage.allocation.unattributedTokens > 0 ||
    usage.allocation.recipients.some(
      (recipient) => recipient.estimatedTokens > 0
    );
  const tokens =
    share.provenTokens > 0 || !unresolved ? share.provenTokens : null;
  const costUsd =
    tokens !== null && money && share.unpricedProvenTokens === 0
      ? money.provenMicros / MICROS_PER_USD
      : null;
  return { tokens, costUsd };
}
