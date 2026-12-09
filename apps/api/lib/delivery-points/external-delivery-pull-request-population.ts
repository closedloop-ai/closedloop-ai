import { withDb } from "@repo/database";

const LOOKUP_CHUNK = 200;

export type ExternalDeliveryPullRequestRef = {
  readonly repositoryFullName: string;
  readonly number: number;
};

export type ExternalDeliveryPullRequestCandidate = {
  readonly detailId: string;
  readonly branchArtifactId: string;
  readonly artifactId: string | null;
};

export function externalDeliveryPullRequestKey(
  repositoryFullName: string,
  number: number
): string {
  return `${repositoryFullName}#${number}`;
}

export async function readExternalDeliveryPullRequestCandidates(
  organizationId: string,
  refs: readonly ExternalDeliveryPullRequestRef[]
): Promise<Map<string, ExternalDeliveryPullRequestCandidate[]>> {
  const wanted = new Map<string, ExternalDeliveryPullRequestRef>();
  for (const ref of refs) {
    wanted.set(
      externalDeliveryPullRequestKey(ref.repositoryFullName, ref.number),
      ref
    );
  }

  const byKey = new Map<string, ExternalDeliveryPullRequestCandidate[]>();
  const pending = [...wanted.values()];
  for (let index = 0; index < pending.length; index += LOOKUP_CHUNK) {
    const chunk = pending.slice(index, index + LOOKUP_CHUNK);
    const rows = await withDb((db) =>
      db.pullRequestDetail.findMany({
        where: {
          organizationId,
          OR: chunk.map((ref) => ({
            repositoryFullName: ref.repositoryFullName,
            number: ref.number,
          })),
        },
        select: {
          id: true,
          artifactId: true,
          branchArtifactId: true,
          repositoryFullName: true,
          number: true,
        },
      })
    );
    for (const row of rows) {
      if (!row.repositoryFullName) {
        continue;
      }
      const key = externalDeliveryPullRequestKey(
        row.repositoryFullName,
        row.number
      );
      const bucket = byKey.get(key) ?? [];
      bucket.push({
        detailId: row.id,
        branchArtifactId: row.branchArtifactId,
        artifactId: row.artifactId,
      });
      byKey.set(key, bucket);
    }
  }
  return byKey;
}
