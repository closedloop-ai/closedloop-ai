import {
  type Allocation,
  type AssociateUsageInput,
  type PricedAllocation,
  type QualifyingOperation,
  type UsageObservation,
  UsageOperationClass,
  type UsageProof,
} from "@repo/lib/allocation/allocation-contract";
import type { AllocationPriceEvent } from "@repo/lib/allocation/allocation-sql-types";
import { runAllocationSql } from "@/__tests__/support/agent-sessions/attribution/allocation-payload.test-db";

const MICROS_PER_USD = 1_000_000;

export type AllocationFixtureInput = {
  units: readonly UsageObservation[];
  proofs: readonly UsageProof[];
  recipients: readonly string[];
  unpricedPriceKeys?: ReadonlySet<string>;
  microsPerToken?:
    | number
    | ((priceKey: string, unit: UsageObservation) => number);
  priced?: boolean;
};

export type AllocationFixture = {
  units: UsageObservation[];
  proofs: UsageProof[];
  allocation: Allocation;
  priced: PricedAllocation | null;
  unpricedPriceKeys: ReadonlySet<string>;
  priceEvents: AllocationPriceEvent[];
};

export async function allocateFixture(
  input: AllocationFixtureInput
): Promise<AllocationFixture> {
  const unpricedPriceKeys = input.unpricedPriceKeys ?? new Set<string>();
  const units: UsageObservation[] = [];
  const proofs: UsageProof[] = [];
  const operations: QualifyingOperation[] = [];
  assertProofsMatchUnits(input.units, input.proofs);
  for (const unit of input.units) {
    const proof = input.proofs.find(
      (each) => each.sourceKey === unit.sourceKey
    );
    if (proof === undefined) {
      units.push(unit);
      continue;
    }
    const requestKey = `fixture:${unit.sourceKey}`;
    units.push({ ...unit, tokens: proof.tokens, requestKeys: [requestKey] });
    proofs.push(proof);
    operations.push({
      recipientKey: proof.recipientKey,
      operationClass: UsageOperationClass.Plan,
      agentId: null,
      atMs: null,
      requestKey,
    });
    if (unit.tokens > proof.tokens) {
      units.push({
        ...unit,
        sourceKey: `${unit.sourceKey}#rest`,
        tokens: unit.tokens - proof.tokens,
      });
    }
  }
  const microsFor = (priceKey: string, unit: UsageObservation) =>
    typeof input.microsPerToken === "function"
      ? input.microsPerToken(priceKey, unit)
      : (input.microsPerToken ?? 3);
  const priceEvents = units.map((unit): AllocationPriceEvent => {
    const isUnpriced = unpricedPriceKeys.has(unit.priceKey);
    return {
      priceKey: unit.priceKey,
      cost: isUnpriced
        ? null
        : String(
            (unit.tokens * microsFor(unit.priceKey, unit)) / MICROS_PER_USD
          ),
    };
  });
  const pricing = input.priced === false ? null : { events: priceEvents };
  const result = await runAllocationSql({
    units,
    segments: [],
    operations,
    workItemRecipients: new Map(),
    recipients: input.recipients,
    pricing,
  });
  if (!result.ok) {
    throw new Error(`fixture did not reconcile: ${result.error.kind}`);
  }
  return {
    units,
    proofs: result.value.proofs,
    allocation: result.value.allocation,
    priced: result.value.priced,
    unpricedPriceKeys,
    priceEvents: pricing?.events ?? [],
  };
}

export async function associateFixture(input: AssociateUsageInput) {
  const recipients = new Set([
    ...input.operations.map((operation) => operation.recipientKey),
    ...input.workItemRecipients.values(),
  ]);
  const result = await runAllocationSql({
    ...input,
    recipients: [...recipients],
    pricing: null,
  });
  if (!result.ok) {
    throw new Error(`fixture did not reconcile: ${result.error.kind}`);
  }
  return { proofs: result.value.proofs, unproven: result.value.unproven };
}

function assertProofsMatchUnits(
  units: readonly UsageObservation[],
  proofs: readonly UsageProof[]
) {
  const tokensBySource = new Map(
    units.map((unit) => [unit.sourceKey, unit.tokens])
  );
  const seen = new Set<string>();
  for (const proof of proofs) {
    const unitTokens = tokensBySource.get(proof.sourceKey);
    if (unitTokens === undefined) {
      throw new Error(`fixture proof matches no unit: ${proof.sourceKey}`);
    }
    if (seen.has(proof.sourceKey)) {
      throw new Error(`fixture has two proofs for ${proof.sourceKey}`);
    }
    if (proof.tokens > unitTokens) {
      throw new Error(
        `fixture proof exceeds its unit: ${proof.sourceKey} ${proof.tokens} > ${unitTokens}`
      );
    }
    seen.add(proof.sourceKey);
  }
}
