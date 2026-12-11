import { withDb } from "@repo/database";
import {
  encryptSecret,
  KmsSecretPurpose,
  secretLastFour,
} from "@/lib/crypto/kms-secret";

export type PenseroCredentialInfo = {
  isSet: boolean;
  lastFour: string | null;
  baseUrl: string | null;
  teamIdentifiers: string[];
  setAt: Date | null;
};

const NOT_CONFIGURED: PenseroCredentialInfo = {
  isSet: false,
  lastFour: null,
  baseUrl: null,
  teamIdentifiers: [],
  setAt: null,
};

export const penseroIntegrationService = {
  async setOrgCredential(
    organizationId: string,
    credential: {
      token: string;
      baseUrl?: string | null;
      teamIdentifiers?: readonly string[];
    }
  ): Promise<PenseroCredentialInfo> {
    const apiTokenEncrypted = await encryptSecret(
      credential.token,
      KmsSecretPurpose.PenseroApiToken
    );
    const apiTokenLastFour = secretLastFour(credential.token);
    const baseUrl = credential.baseUrl ?? null;
    const teamIdentifiers = credential.teamIdentifiers
      ? [...credential.teamIdentifiers]
      : undefined;
    const setAt = new Date();

    const row = await withDb((db) =>
      db.penseroIntegration.upsert({
        where: { organizationId },
        create: {
          organizationId,
          apiTokenEncrypted,
          apiTokenLastFour,
          baseUrl,
          teamIdentifiers: teamIdentifiers ?? [],
          setAt,
        },
        update: {
          apiTokenEncrypted,
          apiTokenLastFour,
          baseUrl,
          ...(teamIdentifiers ? { teamIdentifiers } : {}),
          setAt,
        },
        select: {
          apiTokenLastFour: true,
          baseUrl: true,
          teamIdentifiers: true,
          setAt: true,
        },
      })
    );

    return {
      isSet: true,
      lastFour: row.apiTokenLastFour,
      baseUrl: row.baseUrl,
      teamIdentifiers: row.teamIdentifiers,
      setAt: row.setAt,
    };
  },

  async removeOrgCredential(organizationId: string): Promise<void> {
    await withDb((db) =>
      db.penseroIntegration.deleteMany({ where: { organizationId } })
    );
  },

  async getOrgCredentialInfo(
    organizationId: string
  ): Promise<PenseroCredentialInfo> {
    const row = await withDb((db) =>
      db.penseroIntegration.findUnique({
        where: { organizationId },
        select: {
          apiTokenLastFour: true,
          baseUrl: true,
          teamIdentifiers: true,
          setAt: true,
        },
      })
    );

    if (!row) {
      return NOT_CONFIGURED;
    }

    return {
      isSet: true,
      lastFour: row.apiTokenLastFour,
      baseUrl: row.baseUrl,
      teamIdentifiers: row.teamIdentifiers,
      setAt: row.setAt,
    };
  },
};
