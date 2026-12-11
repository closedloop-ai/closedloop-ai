import type { NumeratorProvider } from "@repo/api/src/types/numerator-provider";
import { withDb } from "@repo/database";
import type { DeliveryMatchTarget } from "./delivery-point-matcher";
import type { NormalizedDeliveryPoint } from "./delivery-point-record";
import { deliveryPointProviderFor } from "./provider-bindings";

export type DeliveryPointWrite = {
  readonly point: NormalizedDeliveryPoint;
  readonly target: DeliveryMatchTarget;
  readonly userId: string | null;
};

export type DeliveryPointPersistResult = {
  readonly rowsWritten: number;
  readonly artifactAssociationsWritten: number;
};

export async function persistDeliveryPoints(
  organizationId: string,
  providerId: NumeratorProvider,
  writes: readonly DeliveryPointWrite[]
): Promise<DeliveryPointPersistResult> {
  const provider = requireDeliveryPointProvider(providerId);

  let rowsWritten = 0;
  let artifactAssociationsWritten = 0;

  for (const write of writes) {
    const { point, target } = write;

    const persisted = {
      itemType: point.itemType,
      rawItemType: point.rawItemType,
      role: point.role,
      rawRole: point.rawRole,
      points: point.points,
      deliveredOn: new Date(`${point.deliveredOn}T00:00:00.000Z`),
      title: point.title,
      providerInteractionId: point.providerInteractionId,
      providerPersonId: point.providerPersonId,
      personEmail: point.personEmail,
      userId: write.userId,
      repositoryFullName: target.repositoryFullName,
      pullRequestNumber: target.pullRequestNumber,
      pullRequestDetailId: target.pullRequestDetailId,
      branchArtifactId: target.branchArtifactId,
      matchOutcome: target.outcome,
    };

    const associationsWritten = await withDb.tx(async (db) => {
      const deliveryPoint = await db.deliveryPoint.upsert({
        where: {
          organizationId_provider_providerItemId: {
            organizationId,
            provider,
            providerItemId: point.providerItemId,
          },
        },
        create: {
          organizationId,
          provider,
          providerItemId: point.providerItemId,
          ...persisted,
        },
        update: persisted,
        select: { id: true },
      });
      return await replaceArtifactAssociations(
        db,
        organizationId,
        deliveryPoint.id,
        target
      );
    });
    rowsWritten += 1;
    artifactAssociationsWritten += associationsWritten;
  }

  return { rowsWritten, artifactAssociationsWritten };
}

type DeliveryPointArtifactWriter = {
  deliveryPointArtifact: {
    deleteMany: (args: {
      where: { deliveryPointId: string };
    }) => Promise<{ count: number }>;
    createMany: (args: {
      data: {
        deliveryPointId: string;
        artifactId: string;
        organizationId: string;
        source: DeliveryPointWrite["target"]["artifacts"][number]["source"];
      }[];
    }) => Promise<{ count: number }>;
  };
};

async function replaceArtifactAssociations(
  db: DeliveryPointArtifactWriter,
  organizationId: string,
  deliveryPointId: string,
  target: DeliveryMatchTarget
): Promise<number> {
  await db.deliveryPointArtifact.deleteMany({ where: { deliveryPointId } });
  if (target.artifacts.length === 0) {
    return 0;
  }
  const deduped = new Map(
    target.artifacts.map((association) => [
      association.artifactId,
      association.source,
    ])
  );
  const created = await db.deliveryPointArtifact.createMany({
    data: [...deduped].map(([artifactId, source]) => ({
      deliveryPointId,
      artifactId,
      organizationId,
      source,
    })),
  });
  return created.count;
}

export function requireDeliveryPointProvider(providerId: NumeratorProvider) {
  const provider = deliveryPointProviderFor(providerId);
  if (!provider) {
    throw new Error(
      `Numerator provider "${providerId}" is derived from our own data and has no delivery-point rows to persist.`
    );
  }
  return provider;
}
