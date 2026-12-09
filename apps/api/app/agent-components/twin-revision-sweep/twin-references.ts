import { normalizeAgentComponentInvocationKey } from "@repo/api/src/types/agent-component-invocation";
import type { TransactionClient } from "@repo/database";
import { nameLevelInventoryWhere } from "../content-hash-identity";
import { type TwinReference, twinReferenceHashes } from "./twin-revisions";

export async function isTwinReferenced(
  tx: TransactionClient,
  identified: TwinReference
): Promise<boolean> {
  const { twin } = identified;
  const { organizationId, componentKind } = twin;
  const hashes = twinReferenceHashes(identified);
  const inventory = await tx.agentComponent.findFirst({
    where: {
      organizationId,
      componentKind,
      contentHash: { in: [...new Set([twin.contentHash, ...hashes])] },
    },
    select: { id: true },
  });
  if (inventory) {
    return true;
  }
  const linkedArm = await definitionVersionArm(tx, identified, hashes);
  const usage = await tx.agentComponentSessionUsage.findFirst({
    where: {
      componentKind,
      session: { artifact: { organizationId } },
      OR: [{ componentVersionHash: { in: hashes } }, ...linkedArm],
    },
    select: { id: true },
  });
  if (usage) {
    return true;
  }
  const components = await tx.agentComponent.findMany({
    where: {
      organizationId,
      componentKind,
      OR: [
        nameLevelInventoryWhere(twin.componentKey),
        { componentKey: null, externalComponentId: twin.componentKey },
      ],
    },
    select: { id: true },
  });
  const invocation = await tx.agentComponentInvocation.findFirst({
    where: {
      generation: { session: { artifact: { organizationId } } },
      OR: [
        ...linkedArm,
        ...(components.length > 0
          ? [
              {
                agentComponentId: { in: components.map((row) => row.id) },
                definitionHash: { in: hashes },
              },
            ]
          : []),
        {
          agentComponentId: null,
          componentKind,
          componentKeyNormalized: normalizeAgentComponentInvocationKey(
            twin.componentKey
          ),
          definitionHash: { in: hashes },
        },
      ],
    },
    select: { id: true },
  });
  return invocation !== null;
}

async function definitionVersionArm(
  tx: TransactionClient,
  { twin, sharedHashes }: TwinReference,
  hashes: string[]
): Promise<{ definitionVersionId: { in: string[] } }[]> {
  const rows = await tx.definitionVersion.findMany({
    where: {
      organizationId: twin.organizationId,
      definitionHash: { in: hashes },
    },
    select: { id: true },
  });
  const ids = new Set(rows.map((row) => row.id));
  const linkedHash = twin.definitionVersion?.definitionHash;
  if (
    twin.definitionVersionId &&
    !(linkedHash && sharedHashes.has(linkedHash))
  ) {
    ids.add(twin.definitionVersionId);
  }
  return ids.size > 0 ? [{ definitionVersionId: { in: [...ids] } }] : [];
}
