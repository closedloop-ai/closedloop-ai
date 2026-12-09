import { DecryptCommand, EncryptCommand, KMSClient } from "@aws-sdk/client-kms";
import { getAwsCredentials } from "@repo/aws/credentials";
import {
  boundedRequestHandler,
  CONTROL_PLANE_BOUNDS,
} from "@repo/aws/request-handler";

const INTEGRATION_ENCRYPTION_CONTEXT = {
  purpose: "integration-token",
} as const;

let _kmsClient: KMSClient | null = null;

function getKmsClient(): KMSClient {
  if (!_kmsClient) {
    _kmsClient = new KMSClient({
      region: process.env.AWS_REGION ?? "us-east-1",
      credentials: getAwsCredentials(),
      requestHandler: boundedRequestHandler(CONTROL_PLANE_BOUNDS),
    });
  }
  return _kmsClient;
}

function requireKmsKeyArn(): string {
  const arn = process.env.KMS_KEY_ARN;
  if (!arn) {
    throw new Error("KMS_KEY_ARN is not configured");
  }
  return arn;
}

export async function encryptIntegrationToken(token: string): Promise<string> {
  const result = await getKmsClient().send(
    new EncryptCommand({
      KeyId: requireKmsKeyArn(),
      Plaintext: Buffer.from(token, "utf-8"),
      EncryptionContext: INTEGRATION_ENCRYPTION_CONTEXT,
    })
  );

  if (!result.CiphertextBlob) {
    throw new Error("KMS encryption failed: empty ciphertext");
  }

  return Buffer.from(result.CiphertextBlob).toString("base64");
}

export async function decryptIntegrationToken(
  encrypted: string
): Promise<string> {
  const result = await getKmsClient().send(
    new DecryptCommand({
      CiphertextBlob: Buffer.from(encrypted, "base64"),
      EncryptionContext: INTEGRATION_ENCRYPTION_CONTEXT,
    })
  );

  if (!result.Plaintext) {
    throw new Error("KMS decryption failed: empty plaintext");
  }

  return Buffer.from(result.Plaintext).toString("utf-8");
}

export async function encryptTokenPair(
  accessToken: string,
  refreshToken: string | null | undefined
): Promise<{
  encryptedAccessToken: string;
  encryptedRefreshToken: string | null;
}> {
  const [encryptedAccessToken, encryptedRefreshToken] = await Promise.all([
    encryptIntegrationToken(accessToken),
    refreshToken
      ? encryptIntegrationToken(refreshToken)
      : Promise.resolve(null),
  ]);
  return { encryptedAccessToken, encryptedRefreshToken };
}

export type IntegrationTokenColumns = {
  accessTokenEncrypted: string;
  refreshTokenEncrypted?: string;
};

export async function buildIntegrationTokenColumns(
  accessToken: string,
  refreshToken: string | null | undefined
): Promise<IntegrationTokenColumns> {
  const { encryptedAccessToken, encryptedRefreshToken } =
    await encryptTokenPair(accessToken, refreshToken);
  return {
    accessTokenEncrypted: encryptedAccessToken,
    ...(encryptedRefreshToken === null
      ? {}
      : { refreshTokenEncrypted: encryptedRefreshToken }),
  };
}

export function resolveEncryptedIntegrationToken(
  encrypted: string | null
): Promise<string | null> {
  return encrypted ? decryptIntegrationToken(encrypted) : Promise.resolve(null);
}
