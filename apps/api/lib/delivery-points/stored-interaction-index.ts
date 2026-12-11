import type { NumeratorProvider } from "@repo/api/src/types/numerator-provider";
import { withDb } from "@repo/database";
import {
  type InteractionIndex,
  type InteractionObservation,
  indexInteractionObservations,
} from "@repo/pensero/delivery-interaction-join";
import { parsePullRequestRefFullName } from "@repo/pensero/delivery-parse";
import { requireDeliveryPointProvider } from "./delivery-point-store";
import { chunked } from "./lookup-chunk";

export async function readStoredInteractionIndex(
  organizationId: string,
  providerId: NumeratorProvider,
  interactionIds: readonly string[]
): Promise<InteractionIndex> {
  const provider = requireDeliveryPointProvider(providerId);
  const wanted = [...new Set(interactionIds)].filter((id) => id.length > 0);
  if (wanted.length === 0) {
    return new Map();
  }

  const observations: InteractionObservation[] = [];
  for (const chunk of chunked(wanted)) {
    const stored = await withDb((db) =>
      db.deliveryPoint.findMany({
        where: {
          organizationId,
          provider,
          providerInteractionId: { in: chunk },
          repositoryFullName: { not: null },
          pullRequestNumber: { not: null },
        },
        select: {
          providerInteractionId: true,
          repositoryFullName: true,
          pullRequestNumber: true,
        },
      })
    );
    for (const row of stored) {
      const observation = toInteractionObservation(row);
      if (observation) {
        observations.push(observation);
      }
    }
  }
  return indexInteractionObservations(observations);
}

function toInteractionObservation(row: {
  providerInteractionId: string | null;
  repositoryFullName: string | null;
  pullRequestNumber: number | null;
}): InteractionObservation | null {
  if (!(row.providerInteractionId && row.repositoryFullName)) {
    return null;
  }
  if (row.pullRequestNumber === null) {
    return null;
  }
  const ref = parsePullRequestRefFullName(
    row.repositoryFullName,
    row.pullRequestNumber
  );
  return ref ? { interactionId: row.providerInteractionId, ref } : null;
}
