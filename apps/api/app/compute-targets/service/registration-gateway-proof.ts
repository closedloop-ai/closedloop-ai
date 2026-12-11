import { ApiKeySource, withDb } from "@repo/database";
import { verifyDesktopSessionPop } from "@/lib/auth/desktop-session-pop";
import { usableApiKeyWhere } from "@/lib/auth/usable-api-key-where";

export type RegistrationCredential = {
  desktopSessionId?: string;
  apiKeyId?: string;
  request: Request;
};

/** Registration evidence is usable only with its own authenticated gateway. */
export function hasRegistrationGatewayProof(
  scope: { organizationId: string; userId: string },
  gatewayId: string,
  credential: RegistrationCredential | undefined,
  now: Date
): Promise<boolean> {
  if (credential?.desktopSessionId) {
    return readRegistrationSessionGateway(
      scope,
      credential.desktopSessionId,
      now,
      gatewayId
    ).then((boundGateway) => boundGateway === gatewayId);
  }
  if (credential?.apiKeyId) {
    return withDb(async (db) => {
      const apiKey = await db.apiKey.findFirst({
        where: {
          ...scope,
          id: credential.apiKeyId,
          gatewayId,
          source: ApiKeySource.DESKTOP_MANAGED,
          ...usableApiKeyWhere(now),
        },
        select: { boundPublicKey: true },
      });
      return Boolean(
        apiKey?.boundPublicKey &&
          verifyDesktopSessionPop({
            request: credential.request,
            expectedGatewayId: gatewayId,
            boundPublicKeyPem: apiKey.boundPublicKey,
            now,
          }).ok
      );
    });
  }
  return Promise.resolve(false);
}

/** Resolves the gateway belonging to a still-active, authenticated Desktop session. */
export async function readRegistrationSessionGateway(
  scope: { organizationId: string; userId: string },
  desktopSessionId: string,
  now: Date,
  gatewayId?: string
): Promise<string | null> {
  const session = await withDb((db) =>
    db.desktopSession.findFirst({
      where: {
        organizationId: scope.organizationId,
        userId: scope.userId,
        id: desktopSessionId,
        ...(gatewayId ? { gatewayId } : {}),
        revokedAt: null,
        expiresAt: { gt: now },
      },
      select: { gatewayId: true },
    })
  );
  return session?.gatewayId ?? null;
}
