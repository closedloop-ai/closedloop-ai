import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import {
  ApiKeyScope,
  DESKTOP_POP_GATEWAY_ID_HEADER,
  DESKTOP_POP_SIGNATURE_HEADER,
  DESKTOP_POP_TIMESTAMP_HEADER,
} from "@repo/api/src/types/api-key";
import { ApiKeySource, withDb } from "@repo/database";
import type { AuthContext } from "@/lib/auth/with-auth";

export type Install = {
  auth: AuthContext;
  gatewayId: string;
  proofHeaders?: () => Record<string, string>;
};

export async function seedManagedInstall(
  install: Install,
  sessions: Map<string, AuthContext>
): Promise<Install> {
  const { id: userId, organizationId } = install.auth.user;
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const { id: apiKeyId } = await withDb((db) =>
    db.apiKey.create({
      data: {
        userId,
        organizationId,
        gatewayId: install.gatewayId,
        source: ApiKeySource.DESKTOP_MANAGED,
        boundPublicKey: publicKey.export({ type: "spki", format: "pem" }),
        scopes: [ApiKeyScope.Write],
        name: "synthetic credential",
        keyHash: randomUUID(),
        keyPrefix: "fixture",
      },
      select: { id: true },
    })
  );
  const auth: AuthContext = {
    ...install.auth,
    apiKeyId,
    desktopSessionId: undefined,
    authMethod: "api_key",
  };
  sessions.set(apiKeyId, auth);
  return {
    gatewayId: install.gatewayId,
    auth,
    proofHeaders: () => {
      const timestamp = String(Math.floor(Date.now() / 1000));
      const canonical = [
        "POST",
        "/compute-targets/register",
        timestamp,
        install.gatewayId,
      ].join("\n");
      return {
        [DESKTOP_POP_GATEWAY_ID_HEADER]: install.gatewayId,
        [DESKTOP_POP_TIMESTAMP_HEADER]: timestamp,
        [DESKTOP_POP_SIGNATURE_HEADER]: sign(
          null,
          Buffer.from(canonical),
          privateKey
        ).toString("base64url"),
      };
    },
  };
}
