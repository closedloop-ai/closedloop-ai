import { DecryptCommand, EncryptCommand, KMSClient } from "@aws-sdk/client-kms";
import { getAwsCredentials } from "@repo/aws/credentials";
import {
  boundedRequestHandler,
  CONTROL_PLANE_BOUNDS,
} from "@repo/aws/request-handler";

export const KmsSecretPurpose = {
  PenseroApiToken: "pensero-api-token",
} as const;
export type KmsSecretPurpose =
  (typeof KmsSecretPurpose)[keyof typeof KmsSecretPurpose];

let cachedClient: KMSClient | null = null;

function getKmsClient(): KMSClient {
  if (!cachedClient) {
    cachedClient = new KMSClient({
      region: process.env.AWS_REGION ?? "us-east-1",
      credentials: getAwsCredentials(),
      requestHandler: boundedRequestHandler(CONTROL_PLANE_BOUNDS),
    });
  }
  return cachedClient;
}

function requireKmsKeyArn(): string {
  const arn = process.env.KMS_KEY_ARN;
  if (!arn) {
    throw new Error("KMS_KEY_ARN is not configured");
  }
  return arn;
}

export async function encryptSecret(
  plaintext: string,
  purpose: KmsSecretPurpose
): Promise<string> {
  const result = await getKmsClient().send(
    new EncryptCommand({
      KeyId: requireKmsKeyArn(),
      Plaintext: Buffer.from(plaintext, "utf-8"),
      EncryptionContext: { purpose },
    })
  );

  if (!result.CiphertextBlob) {
    throw new Error("KMS encryption failed: empty ciphertext");
  }

  return Buffer.from(result.CiphertextBlob).toString("base64");
}

export function secretLastFour(secret: string): string {
  return secret.slice(-4);
}

export async function decryptSecret(
  ciphertext: string,
  purpose: KmsSecretPurpose
): Promise<string> {
  const result = await getKmsClient().send(
    new DecryptCommand({
      CiphertextBlob: Buffer.from(ciphertext, "base64"),
      EncryptionContext: { purpose },
    })
  );

  if (!result.Plaintext) {
    throw new Error("KMS decryption failed: empty plaintext");
  }

  return Buffer.from(result.Plaintext).toString("utf-8");
}
