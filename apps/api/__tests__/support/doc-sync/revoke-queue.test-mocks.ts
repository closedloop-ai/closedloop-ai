import type { DeactivatedRevokeTarget } from "@/app/doc-sync/internal/revoke-queue";

export async function deactivateAndRecordRevokes(
  deactivate: () => Promise<readonly DeactivatedRevokeTarget[]>
) {
  return (await deactivate()).map(({ target }) => target);
}
