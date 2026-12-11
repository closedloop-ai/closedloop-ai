import { ArtifactType, withDb } from "@repo/database";
import { isUuid } from "@/lib/is-uuid";
import {
  type RecordWriteInTransaction,
  writeInShape,
} from "@/lib/record-write-in-transaction";

export async function deleteBranchArtifact(
  id: string,
  organizationId: string,
  recordWrite?: RecordWriteInTransaction<{ artifactId: string }>
): Promise<boolean> {
  if (!isUuid(id)) {
    return false;
  }
  return await writeInShape(recordWrite, {
    unrecorded: async () => {
      const result = await withDb((db) =>
        db.artifact.deleteMany({
          where: { id, organizationId, type: ArtifactType.BRANCH },
        })
      );
      return result.count > 0;
    },
    recorded: (record) =>
      withDb.tx(async (tx) => {
        const result = await tx.artifact.deleteMany({
          where: { id, organizationId, type: ArtifactType.BRANCH },
        });
        if (result.count === 0) {
          return false;
        }
        await record(tx, { artifactId: id });
        return true;
      }),
  });
}
