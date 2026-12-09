import {
  boundedRequestHandler,
  CONTROL_PLANE_BOUNDS,
} from "@repo/aws/request-handler";
import { beforeEach, describe, expect, it, vi } from "vitest";

type ClientConfig = {
  requestHandler?: unknown;
};

const { kmsClientConfigs } = vi.hoisted(() => ({
  kmsClientConfigs: [] as ClientConfig[],
}));

vi.mock("@repo/aws/credentials", () => ({
  getAwsCredentials: vi.fn().mockReturnValue(undefined),
}));

vi.mock("@aws-sdk/client-kms", () => {
  class KmsClientMock {
    send = vi.fn().mockResolvedValue({ CiphertextBlob: new Uint8Array([1]) });
    constructor(config: ClientConfig) {
      kmsClientConfigs.push(config);
    }
  }
  class CommandMock {
    input: unknown;
    constructor(input: unknown) {
      this.input = input;
    }
  }
  return {
    KMSClient: KmsClientMock,
    EncryptCommand: CommandMock,
    DecryptCommand: CommandMock,
  };
});

vi.mock("@repo/observability/log", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

describe("AWS client request bounds", () => {
  beforeEach(() => {
    kmsClientConfigs.length = 0;
    vi.resetModules();
    process.env.KMS_KEY_ARN =
      "arn:aws:kms:us-east-1:000000000000:key/00000000-0000-0000-0000-000000000000";
  });

  it("builds the integration-token KMS client with the shared control-plane bound", async () => {
    const { encryptIntegrationToken } = await import(
      "@/lib/integration-encryption"
    );

    await encryptIntegrationToken("token");

    expect(kmsClientConfigs).toHaveLength(1);
    expect(kmsClientConfigs[0].requestHandler).toEqual(
      boundedRequestHandler(CONTROL_PLANE_BOUNDS)
    );
  });

  it("builds the secrets-at-rest KMS client with the shared control-plane bound", async () => {
    const { encryptSecret, KmsSecretPurpose } = await import(
      "@/lib/crypto/kms-secret"
    );

    await encryptSecret("secret", KmsSecretPurpose.PenseroApiToken);

    expect(kmsClientConfigs).toHaveLength(1);
    expect(kmsClientConfigs[0].requestHandler).toEqual(
      boundedRequestHandler(CONTROL_PLANE_BOUNDS)
    );
  });
});
