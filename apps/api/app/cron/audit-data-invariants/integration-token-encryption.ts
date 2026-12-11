import { withDb } from "@repo/database";
import { IntegrationTokenOwner } from "@/lib/observability/integration-token-plaintext-telemetry";

const NO_ACCESS_CIPHERTEXT_WHERE = {
  OR: [{ accessTokenEncrypted: null }, { accessTokenEncrypted: "" }],
};

export type IntegrationTokenOwnerBacklog = {
  owner: IntegrationTokenOwner;
  unencrypted: number;
};

export type IntegrationTokenEncryptionBacklog = {
  unencrypted: number;
  byOwner: IntegrationTokenOwnerBacklog[];
};

export function checkIntegrationTokenEncryption(): Promise<IntegrationTokenEncryptionBacklog> {
  return withDb(async (db) => {
    const [googleUnencrypted, linearUnencrypted] = await Promise.all([
      db.googleIntegration.count({ where: NO_ACCESS_CIPHERTEXT_WHERE }),
      db.linearIntegration.count({ where: NO_ACCESS_CIPHERTEXT_WHERE }),
    ]);

    const backlogByOwner: Record<
      IntegrationTokenOwner,
      IntegrationTokenOwnerBacklog | null
    > = {
      [IntegrationTokenOwner.Google]: {
        owner: IntegrationTokenOwner.Google,
        unencrypted: googleUnencrypted,
      },
      [IntegrationTokenOwner.Linear]: {
        owner: IntegrationTokenOwner.Linear,
        unencrypted: linearUnencrypted,
      },
      [IntegrationTokenOwner.Slack]: null,
    };
    const byOwner = Object.values(backlogByOwner).filter(
      (entry): entry is IntegrationTokenOwnerBacklog => entry !== null
    );

    return {
      unencrypted: googleUnencrypted + linearUnencrypted,
      byOwner,
    };
  });
}
